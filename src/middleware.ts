import { NextRequest, NextResponse } from "next/server";
import { verifyToken, getAuthUserByToken, type JwtPayload } from "@/lib/auth";
import { canAccessPath, getDefaultAdminPath } from "@/lib/permissions";
import { isBillingLocked } from "@/lib/billing";
import { getClientIp } from "@/lib/clientIp";
import { isRateLimited, loginRateLimit, registerRateLimit, forgotPasswordRateLimit, resetPasswordRateLimit, bookingRateLimit, invoicePdfRateLimit } from "@/lib/rateLimit";
import { ELEVIRE_HOSTNAME } from "@/lib/site";
import { supportBlockReason } from "@/lib/supportSession";

// elevire.yeyu.co'dan gelen, giriş yapmamış ziyaretçiler kök yolda ("/")
// dahili sipariş aracı yerine doğrudan landing sayfasına (/elevire)
// yönlendirilir — lastik.yeyu.co/ustalas-service.vercel.app'te davranış
// değişmez (/admin/login). Eskiden bu, Elevire AYRI bir Vercel
// projesindeyken sadece o projede set edilen bir LANDING_REDIRECT env
// değişkeniyle yapılıyordu — 2026-10-01'de üç domain de AYNI Vercel
// projesine/env değişkenlerine taşındığından (bkz. multi_tenant_migration
// hafızası) artık host'a göre karar vermek gerekiyor, tek bir global env
// değişkeni üç domain'i de aynı anda etkilerdi. Host sabiti: src/lib/site.ts.

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const token = request.cookies.get("auth_token")?.value;

  // Faturalandırma kilidi — daha önce sadece sayfa yönlendirmesinde
  // uygulanıyordu (bkz. /admin ve / blokları), bu da kilitli bir firmanın
  // sayfa yerine doğrudan API'ye istek atarak (curl, eski bir sekmeden
  // kalan fetch) tüm verisine erişmeye devam edebilmesine yol açıyordu —
  // gerçek bir denetimde bulunup düzeltildi. /api/billing/* ve /api/auth/*
  // hariç tutulur: kilitli bir firma yine giriş yapabilmeli, /me ile kendi
  // durumunu görebilmeli, çıkış yapabilmeli ve /admin/billing üzerinden
  // kendi kendine yeniden abone olabilmeli — aksi halde kilitten çıkış
  // imkânsız hale gelirdi. /api/public/*, /api/webhooks/* ve
  // /api/super-admin/* de bu kontrolün tamamen dışındadır (kimlik
  // doğrulaması farklı veya hiç yok, tenant kavramı yok).
  if (pathname.startsWith("/api/")) {
    // IP bazlı rate limit — sadece kimlik doğrulaması olmayan, kötüye
    // kullanıma açık (brute-force/spam) uçlarda. Diğer tüm /api/* zaten
    // auth arkasında olduğundan buna ihtiyaç duymaz. Redis yoksa/erişilemezse
    // istek engellenmez (bkz. src/lib/rateLimit.ts fail-open).
    if (request.method === "POST" || pathname.startsWith("/api/public/invoice-pdf/")) {
      const limiter =
        pathname === "/api/auth/login" || pathname === "/api/auth/mfa" ? loginRateLimit :
        pathname === "/api/public/register" ? registerRateLimit :
        pathname === "/api/public/forgot-password" ? forgotPasswordRateLimit :
        pathname === "/api/public/reset-password" ? resetPasswordRateLimit :
        /^\/api\/public\/randevu\/[^/]+$/.test(pathname) ? bookingRateLimit :
        pathname.startsWith("/api/public/invoice-pdf/") ? invoicePdfRateLimit :
        null;
      if (limiter && (await isRateLimited(limiter, getClientIp(request)))) {
        return NextResponse.json(
          { error: "Çok fazla istek gönderildi. Lütfen bir süre sonra tekrar deneyin." },
          { status: 429 }
        );
      }
    }

    const exempt =
      pathname.startsWith("/api/public/") ||
      pathname.startsWith("/api/auth/") ||
      pathname.startsWith("/api/billing/") ||
      pathname.startsWith("/api/webhooks/") ||
      pathname.startsWith("/api/super-admin/");

    // Her API route handler'ı kendi başına getAuthUser() çağırıp AYNI JWT
    // doğrulamasını + AYNI "users JOIN tenants" sorgusunu burada zaten
    // yapılmışken bir daha yapıyordu — 82 route'un HER isteğinde çifte iş
    // (gerçek bir Vercel kullanım incelemesinde saptandı: Fluid Active CPU,
    // çağrı sayısına oranla beklenenden yüksekti). Burada BİR KEZ doğrulanan
    // kullanıcı, bir header ile route handler'a taşınır (bkz. src/lib/auth.ts
    // getAuthUser) — handler artık DB'ye/JWT doğrulamasına tekrar gitmez.
    // "x-auth-user", istemcinin taklit ederek kimlik doğrulamayı atlatmasını
    // engellemek için gelen istekten HER ZAMAN silinip yalnızca burada
    // doğrulanan değerle (varsa) yeniden yazılır — asla istemciden geleni
    // olduğu gibi geçirmez.
    const requestHeaders = new Headers(request.headers);
    requestHeaders.delete("x-auth-user");

    // /api/public/* (kimliksiz, ör. randevu formu) ve /api/webhooks/* (sunucu-
    // sunucu) handler'larının HİÇBİRİ getAuthUser() çağırmıyor (doğrulandı) —
    // orada hesaplamak, sırf bu iki yol için gereksiz bir DB sorgusu eklerdi
    // (ör. giriş yapmış bir personelin tarayıcısı kendi randevu formunu
    // ziyaret ettiğinde).
    const needsAuthForward = !pathname.startsWith("/api/public/") && !pathname.startsWith("/api/webhooks/");
    let verifiedUser: JwtPayload | null = null;
    if (needsAuthForward && token) {
      verifiedUser = await getAuthUserByToken(token);
      requestHeaders.set("x-auth-user", JSON.stringify(verifiedUser));
    }

    // Süper Admin destek oturumu (src/lib/supportSession.ts): salt okunurda
    // yazma, her durumda şifre/abonelik/bildirim değişikliği reddedilir.
    if (verifiedUser?.support) {
      const reason = supportBlockReason(pathname, request.method, verifiedUser.support.readOnly);
      if (reason) return NextResponse.json({ error: reason }, { status: 403 });
    }

    if (
      !exempt &&
      verifiedUser &&
      verifiedUser.role !== "super_admin" &&
      // Destek oturumu kilitli (aboneliği bitmiş) firmayı da görebilir; bu
      // firmanın kilidini açmaz, yalnızca bu oturumu muaf tutar.
      !verifiedUser.support &&
      verifiedUser.tenantId != null &&
      isBillingLocked({ billing_status: verifiedUser.billingStatus ?? null, trial_ends_at: verifiedUser.trialEndsAt ?? null, billing_cancel_at_period_end: verifiedUser.billingCancelAtPeriodEnd, billing_period_ends_at: verifiedUser.billingPeriodEndsAt })
    ) {
      return NextResponse.json(
        { error: "Aboneliğinizin süresi doldu. Devam etmek için Genel Ayarlar > Abonelik üzerinden yeniden abone olun." },
        { status: 402 }
      );
    }
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  // Login sayfası — zaten giriş yapmışsa yönlendir
  if (pathname === "/admin/login") {
    if (token) {
      const user = await verifyToken(token);
      if (user) {
        // admin için hızlı yol (DB'ye gitmeden); staff için izinler DB'den
        // taze okunur — aksi halde erişimi olmayan bir sayfaya (ör. eski
        // JWT'deki bayat "/") yönlendirilebilir, bkz. getAuthUserByToken.
        if (user.role === "admin") {
          return NextResponse.redirect(new URL("/admin/orders", request.url));
        }
        const freshUser = await getAuthUserByToken(token);
        const dest = (freshUser && getDefaultAdminPath(freshUser)) || "/";
        return NextResponse.redirect(new URL(dest, request.url));
      }
    }
    return NextResponse.next();
  }

  // Süper Admin Paneli — hiçbir firmaya (tenant) ait olmayan, tüm firmaları
  // yönetebilen ayrı bir üst-düzey rol (bkz. src/app/super-admin/). Normal
  // /admin/* izin sistemine (canAccessPath) hiç girmez, doğrudan role kontrolü.
  if (pathname.startsWith("/super-admin")) {
    if (!token) return NextResponse.redirect(new URL("/admin/login", request.url));
    const user = await verifyToken(token);
    if (!user) {
      const res = NextResponse.redirect(new URL("/admin/login", request.url));
      res.cookies.delete("auth_token");
      return res;
    }
    const freshUser = await getAuthUserByToken(token);
    if (!freshUser || freshUser.role !== "super_admin") {
      const res = NextResponse.redirect(new URL("/admin/login", request.url));
      if (!freshUser) res.cookies.delete("auth_token");
      return res;
    }
    return NextResponse.next();
  }

  if (pathname.startsWith("/admin")) {
    if (!token) return NextResponse.redirect(new URL("/admin/login", request.url));
    const user = await verifyToken(token);
    if (!user) {
      const res = NextResponse.redirect(new URL("/admin/login", request.url));
      res.cookies.delete("auth_token");
      return res;
    }
    // Süper admin hiçbir firmaya ait değil, yanlışlıkla bir firmanın
    // paneline düşmesin.
    if (user.role === "super_admin") return NextResponse.redirect(new URL("/super-admin", request.url));

    // admin için eskiden burada JWT-only bir "hızlı yol" vardı (DB'ye hiç
    // gitmeden) — ama bu, bir firma Süper Admin Paneli'nden Pasif yapılsa
    // bile (bkz. src/app/super-admin/) o firmanın admin'inin sayfa
    // KABUĞUNU (gerçek veri değil, ilk API çağrısına kadar) hâlâ
    // görebilmesine yol açıyordu. Artık role ne olursa olsun DB'den taze
    // is_active/tenant_is_active/tokens_invalid_before kontrolü yapılıyor.
    const freshUser = await getAuthUserByToken(token);
    if (!freshUser) {
      const res = NextResponse.redirect(new URL("/admin/login", request.url));
      res.cookies.delete("auth_token");
      return res;
    }
    // Faturalandırma kilidi (bkz. src/lib/billing.ts) — tenants.is_active'ten
    // AYRI bir mekanizma: kullanıcı giriş yapabilir, sadece /admin/billing
    // dışındaki sayfalara yönlendirilmez (kendi kendine tekrar abone
    // olabilsin diye). role === "admin" bile bu kontrolden muaf değildir —
    // faturalandırmayı yönetmesi gereken tam olarak admin'dir.
    if (
      freshUser.tenantId != null &&
      !pathname.startsWith("/admin/billing") &&
      isBillingLocked({ billing_status: freshUser.billingStatus ?? null, trial_ends_at: freshUser.trialEndsAt ?? null, billing_cancel_at_period_end: freshUser.billingCancelAtPeriodEnd, billing_period_ends_at: freshUser.billingPeriodEndsAt })
    ) {
      return NextResponse.redirect(new URL("/admin/billing", request.url));
    }
    // "/admin"ın kendi sayfası yok (404) — masaüstü kısayolunun açılış adresi
    // (src/app/manifest.ts) ve elle yazanlar girişteki varsayılan sayfaya gider.
    if (pathname === "/admin" || pathname === "/admin/") {
      return NextResponse.redirect(new URL(getDefaultAdminPath(freshUser) ?? "/", request.url));
    }
    if (freshUser.role === "admin") return NextResponse.next();
    if (!canAccessPath(freshUser, pathname)) return NextResponse.redirect(new URL("/", request.url));
    return NextResponse.next();
  }

  // Ana sayfa — giriş yapmış herkes erişebilir. Giriş yapılmamışsa, host
  // elevire.yeyu.co ise pazarlama sayfasına, değilse login'e yönlendirir —
  // ama zaten giriş yapmış birini asla landing'e göndermez (aksi halde "/"'ye
  // giden dahili linkler, ör. Sipariş Ekle, oturum açıkken bile landing'e düşerdi).
  // DB'den taze kontrol (getAuthUserByToken) kullanılır — sadece imza
  // doğrulaması (verifyToken) bir firma Pasif yapıldığında bu en sık
  // ziyaret edilen sayfanın kabuğunun hâlâ görünmesine yol açardı (bkz.
  // /admin bloğundaki aynı düzeltme).
  if (pathname === "/") {
    // request.nextUrl.hostname DEĞİL — yerel/bazı proxy senaryolarında Host
    // header'ını doğru yansıtmadığı gözlendi (gerçek Host header'ı elle
    // okumak daha güvenilir).
    const host = request.headers.get("host") ?? "";
    const isElevireHost = host === ELEVIRE_HOSTNAME;
    // elevire.yeyu.co'da REWRITE (URL çubuğu "/" olarak kalır, içerik /elevire'den
    // sunulur) — diğer domain'lerde login'e gerçek bir REDIRECT (URL değişir,
    // kullanıcı zaten farklı bir sayfaya gidiyor, bunun görünmesi beklenir).
    if (!token) {
      return isElevireHost
        ? NextResponse.rewrite(new URL("/elevire", request.url))
        : NextResponse.redirect(new URL("/admin/login", request.url));
    }
    const user = await getAuthUserByToken(token);
    if (!user) {
      const res = isElevireHost
        ? NextResponse.rewrite(new URL("/elevire", request.url))
        : NextResponse.redirect(new URL("/admin/login", request.url));
      res.cookies.delete("auth_token");
      return res;
    }
    if (user.role === "super_admin") return NextResponse.redirect(new URL("/super-admin", request.url));
    if (
      user.tenantId != null &&
      isBillingLocked({ billing_status: user.billingStatus ?? null, trial_ends_at: user.trialEndsAt ?? null, billing_cancel_at_period_end: user.billingCancelAtPeriodEnd, billing_period_ends_at: user.billingPeriodEndsAt })
    ) {
      return NextResponse.redirect(new URL("/admin/billing", request.url));
    }
    return NextResponse.next();
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/", "/admin/:path*", "/super-admin/:path*", "/api/:path*"],
};
