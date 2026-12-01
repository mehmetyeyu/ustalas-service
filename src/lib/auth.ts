import { SignJWT, jwtVerify } from "jose";
import { resolveBetaVersion, resolveUiVersion, type UiVersion } from "./uiVersion";
import { cookies, headers } from "next/headers";
import * as Sentry from "@sentry/nextjs";
import pool from "./db";
import { hasAddon, type Addon } from "./addons";

const JWT_SECRET = new TextEncoder().encode(process.env.JWT_SECRET!);
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "8h";
// "Beni Hatırla" — giriş formundaki opsiyonel kutu işaretlenirse (bkz.
// /api/auth/login, admin/login/page.tsx) hem JWT'nin hem cookie'nin ömrü
// bununla değiştirilir; işaretlenmezse mevcut davranış (JWT_EXPIRES_IN +
// 12 saatlik cookie) hiç değişmeden kalır. İkisi TEK yerden (burada)
// türetildiği için birbirinden asla sapmaz.
export const REMEMBER_ME_EXPIRES_IN = "30d";
export const REMEMBER_ME_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface JwtPayload {
  userId: number;
  username: string;
  role: string;
  permissions?: string[];
  // role/permissions gibi tenantId de asla JWT imzasından güvenilmez —
  // sadece getAuthUserByToken'ın döndürdüğü nesnede, her istekte taze DB
  // okumasıyla doldurulur (bkz. getAuthUserByToken). Henüz geri
  // doldurulmamış (çok eski) bir kullanıcı için null olabilir.
  tenantId?: number | null;
  // Faturalandırma kilidi (bkz. src/lib/billing.ts, src/middleware.ts) —
  // role/permissions gibi bunlar da her istekte DB'den taze okunur, JWT'ye
  // hiç gömülmez.
  billingStatus?: string | null;
  trialEndsAt?: string | null;
  plan?: string | null;
  billingCancelAtPeriodEnd?: boolean | null;
  billingPeriodEndsAt?: string | null;
  // Son başarısız otomatik yenileme denemesinin iyzico'dan gelen (zaten
  // Türkçe) sebep mesajı — bkz. src/app/api/webhooks/iyzico/route.ts.
  billingLastPaymentError?: string | null;
  // Sahip olunan ücretli ek özellikler (tenant_addons, geri alınmamış). Tek
  // başına "kullanılabilir" demek DEĞİL — abonelik şartıyla birlikte
  // src/lib/addons.ts'teki hasAddon karar verir (bkz. hasUserAddon).
  addons?: string[];
  // Onboarding turu (bkz. src/lib/onboardingTour.ts) kimin görmesi
  // gerektiğini belirlemek için — billingStatus/trialEndsAt gibi bunlar da
  // her istekte DB'den taze okunur, JWT'ye hiç gömülmez.
  isPrimaryAdmin?: boolean;
  onboardingTourCompletedAt?: string | null;
  // Panel görünümü tercihleri (bkz. database/schema.sql ui_version notu) —
  // aynı kullanıcı sorgusundan gelir, ek sorgu yok.
  // uiVersion: kullanıcının GERÇEKTE gördüğü sürüm (emekli sürüm güncele
  // çözülür); uiBetaVersion: önizleyebileceği sonraki sürüm (bkz.
  // src/lib/uiVersion.ts).
  uiVersion?: UiVersion;
  uiTheme?: "system" | "light" | "dark";
  uiBetaVersion?: UiVersion | null;
  // Süper Admin destek oturumu (bkz. src/lib/supportSession.ts): bir
  // firmanın ana yöneticisi adına en fazla 10 dk. İmzalı JWT'den gelir;
  // getAuthUserByToken açan süper adminin hâlâ aktif olduğunu her istekte
  // doğrular. readOnly'de middleware yazma isteklerini reddeder.
  support?: SupportClaim;
  // İki adımlı doğrulama bekleyen giriş (bkz. src/lib/loginSession.ts) — bu
  // token OTURUM DEĞİLDİR; getAuthUserByToken reddeder.
  mfaPending?: boolean;
  rememberMe?: boolean;
  iat?: number;
  iatMs?: number;
}

export interface SupportClaim {
  sid: number; // support_sessions.id — bitirilince oturum anında geçersiz
  byUserId: number;
  byUsername: string;
  readOnly: boolean;
  expMs: number;
}

export async function signToken(payload: JwtPayload, expiresIn: string = JWT_EXPIRES_IN): Promise<string> {
  // iat (jose/JWT standardı) saniyeye yuvarlanır — zorla oturum sonlandırma
  // (tokens_invalid_before) kontrolü milisaniye hassasiyeti gerektirdiğinden
  // ayrıca iatMs de gömülür (bkz. getAuthUser).
  return await new SignJWT({ ...payload, iatMs: Date.now() })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(JWT_SECRET);
}

// Oturum token'ı doğrular. İki adımlı kodu bekleyen giriş token'ı (mfaPending)
// burada reddedilir — middleware'in sayfa korumaları da bunu kullanır.
export async function verifyToken(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    const p = payload as unknown as JwtPayload;
    return p.mfaPending ? null : p;
  } catch {
    return null;
  }
}

// Yalnızca /api/auth/mfa: kod bekleyen giriş token'ı (5 dk).
export async function verifyMfaPendingToken(token: string): Promise<JwtPayload | null> {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET);
    const p = payload as unknown as JwtPayload;
    return p.mfaPending ? p : null;
  } catch {
    return null;
  }
}

// Yetki (role/permissions) her istekte DB'den taze okunur — JWT sadece
// kimliği (userId) doğrulamak için kullanılır. Böylece bir kullanıcının rolü
// veya izinleri değiştirildiğinde ya da hesabı silindiğinde, elindeki eski
// token süresi dolmadan bile artık eski yetkisiyle işlem yapamaz (aksi
// halde token süresine kadar, ör. 8 saat, yetkisi geri alınamazdı). Aynı
// taze-okuma pratiği hesap devre dışı bırakma ve zorla oturum sonlandırma
// (tokens_invalid_before) için de kullanılır — bkz. src/app/api/users/[id]/route.ts.
//
// Gövde `getAuthUserByToken` olarak ayrı tutulur çünkü middleware.ts (Edge
// runtime) `next/headers`'ın `cookies()`'ini kullanamaz — NextRequest'ten
// token'ı zaten kendisi okur, aynı DB-taze mantığı doğrudan token ile çağırır.
export async function getAuthUserByToken(token: string): Promise<JwtPayload | null> {
  const payload = await verifyToken(token);
  if (!payload) return null;

  const result = await pool.query(
    `SELECT u.username, u.role, u.permissions, u.is_active, u.tokens_invalid_before,
            u.is_primary_admin, u.onboarding_tour_completed_at,
            u.ui_version, u.ui_theme, u.ui_beta_version,
            u.tenant_id, t.name AS tenant_name, t.is_active AS tenant_is_active,
            t.billing_status, t.trial_ends_at, t.plan,
            t.billing_cancel_at_period_end, t.billing_period_ends_at, t.billing_last_payment_error,
            ARRAY(SELECT a.addon FROM tenant_addons a WHERE a.tenant_id = u.tenant_id AND a.revoked_at IS NULL) AS addons,
            -- Destek oturumu (yalnızca $2 doluysa): kayıt açık, süresi dolmamış,
            -- açan hâlâ aktif süper admin. Aynı sorguda — ayrı gidiş-dönüş yok.
            ($2::int IS NOT NULL AND EXISTS (
              SELECT 1 FROM support_sessions s JOIN users sa ON sa.id = s.by_user_id AND sa.role = 'super_admin' AND sa.is_active
              WHERE s.id = $2 AND s.by_user_id = $3 AND s.as_user_id = u.id AND s.ended_at IS NULL AND s.expires_at > NOW()
            )) AS support_ok
     FROM users u
     LEFT JOIN tenants t ON t.id = u.tenant_id
     WHERE u.id = $1`,
    [payload.userId, payload.support?.sid ?? null, payload.support?.byUserId ?? null]
  );
  const user = result.rows[0];
  if (!user) return null;
  if (!user.is_active) return null;
  // tenant_id henüz geri doldurulmamış (çok eski/geçiş öncesi) kullanıcılarda
  // NULL olabilir — o durumda firma kontrolü atlanır. tenant_id atanmışsa ve
  // firma pasifleştirilmişse (ileride toplu askıya alma/faturalandırma için)
  // giriş reddedilir — is_active kontrolüyle birebir aynı mantık.
  if (user.tenant_id != null && user.tenant_is_active === false) return null;
  // Bu değişiklikten önce imzalanmış eski token'larda iatMs bulunmaz —
  // öyle bir durumda saniyeye yuvarlanmış standart iat'a düşülür (aşırı
  // uçlarda ~1 sn'lik belirsizlik payı olsa da, kontrolü tamamen atlamaktan
  // çok daha güvenlidir).
  const issuedAtMs = payload.iatMs ?? (payload.iat ? payload.iat * 1000 : undefined);
  if (
    user.tokens_invalid_before &&
    issuedAtMs &&
    issuedAtMs < new Date(user.tokens_invalid_before).getTime()
  ) {
    return null;
  }

  // Sentry'de hataları firma bazında filtreleyebilmek için — tek merkezden
  // (bu fonksiyondan) etiketlendiği için her route'a ayrı ayrı eklenmesi
  // gerekmiyor. Sadece bu isteğin izole scope'unu etiketler, global durum
  // değiştirmez (bkz. @sentry/nextjs'in Next.js için otomatik istek
  // izolasyonu).
  Sentry.setTag("tenant_id", user.tenant_id ?? "yok");
  Sentry.setTag("tenant_name", user.tenant_name ?? "yok");
  Sentry.setUser({ id: String(payload.userId), username: user.username });

  // Destek oturumu: açan süper admin hâlâ aktif mi, süre dolmuş mu (JWT exp
  // zaten 10 dk; expMs ek emniyet). Kayıtlarda kimin yaptığı görünsün diye
  // kullanıcı adı "<süper admin> (destek)" olur.
  let support: SupportClaim | undefined;
  if (payload.support) {
    if (payload.support.expMs < Date.now()) return null;
    if (!user.support_ok) return null;
    support = payload.support;
  }

  return {
    userId: payload.userId,
    username: support ? `${support.byUsername} (destek)` : user.username,
    support,
    role: user.role,
    permissions: user.permissions ?? [],
    tenantId: user.tenant_id ?? null,
    billingStatus: user.billing_status ?? null,
    trialEndsAt: user.trial_ends_at ?? null,
    plan: user.plan ?? null,
    billingCancelAtPeriodEnd: user.billing_cancel_at_period_end ?? null,
    billingPeriodEndsAt: user.billing_period_ends_at ?? null,
    billingLastPaymentError: user.billing_last_payment_error ?? null,
    addons: user.addons ?? [],
    isPrimaryAdmin: user.is_primary_admin ?? false,
    onboardingTourCompletedAt: user.onboarding_tour_completed_at ?? null,
    uiVersion: resolveUiVersion(user.ui_version, resolveBetaVersion(user.ui_beta_version)),
    uiTheme: user.ui_theme === "light" || user.ui_theme === "dark" ? user.ui_theme : "system",
    uiBetaVersion: resolveBetaVersion(user.ui_beta_version),
  };
}

// middleware.ts (Edge, /api/* için) doğrulamayı ZATEN bir kez yapıp sonucu
// "x-auth-user" header'ında bu fonksiyona taşıyor — burada varsa doğrudan
// kullanılır, JWT'yi tekrar çözmez, "users JOIN tenants" sorgusunu tekrar
// atmaz (82 API route'unun her isteğinde çifte iş yapılıyordu, gerçek bir
// Vercel kullanım incelemesiyle saptandı). Header'ı SADECE middleware
// yazabilir — istemciden gelen herhangi bir "x-auth-user" middleware
// tarafından koşulsuz silinip yeniden yazılır, bu yüzden burada güvenle
// güvenilir. Header yoksa (ör. middleware'in kapsamadığı bir çağrı yolu,
// test ortamı) eskisi gibi tam doğrulamaya düşülür.
export async function getAuthUser(): Promise<JwtPayload | null> {
  const headerStore = await headers();
  const forwarded = headerStore.get("x-auth-user");
  if (forwarded != null) {
    try {
      return forwarded === "null" ? null : (JSON.parse(forwarded) as JwtPayload);
    } catch {
      // Beklenmeyen/bozuk içerik — güvenli tarafta kal, aşağıdaki tam
      // doğrulamaya düş.
    }
  }

  const cookieStore = await cookies();
  const token = cookieStore.get("auth_token")?.value;
  if (!token) return null;
  return getAuthUserByToken(token);
}

// Oturumdaki kullanıcının firması bu ek özelliği şu an kullanabilir mi
// (hak + ücretli abonelik, bkz. src/lib/addons.ts).
export function hasUserAddon(user: JwtPayload, addon: Addon): boolean {
  return hasAddon(
    {
      billing_status: user.billingStatus ?? null,
      trial_ends_at: user.trialEndsAt ?? null,
      billing_cancel_at_period_end: user.billingCancelAtPeriodEnd ?? null,
      billing_period_ends_at: user.billingPeriodEndsAt ?? null,
    },
    user.addons,
    addon
  );
}
