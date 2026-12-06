// Hesap kurtarma maili ("Şifremi veya Firma Kodumu unuttum") ve kayıtta
// mükerrer hesap kontrolü — ikisi aynı maili kullanır.
import { createHash, randomBytes } from "node:crypto";
import pool from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { resetPasswordEmail, type ResetAccount } from "@/lib/email/templates";
import { forgotPasswordPerEmailRateLimit, isRateLimited } from "@/lib/rateLimit";

const TOKEN_TTL_MINUTES = 60;

// Kullanıcı adı bu e-posta olan hesaplara (her biri ayrı link, Firma Kodu
// dahil) tek mail. Yalnızca KULLANICI ADI ile eşleşir, iletişim e-postasıyla
// değil — gerekçe: src/app/api/public/forgot-password/route.ts.
export async function sendAccountRecoveryMail(emailTrimmed: string): Promise<void> {
  if (await isRateLimited(forgotPasswordPerEmailRateLimit, emailTrimmed.toLowerCase())) return;
  const { rows } = await pool.query<{ id: number; username: string; code: string; business_name: string }>(
    `SELECT u.id, u.username, t.code, t.name AS business_name
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     WHERE u.is_active AND t.is_active AND u.role <> 'super_admin'
       AND LOWER(u.username) = LOWER($1)
     ORDER BY u.id
     LIMIT 10`,
    [emailTrimmed]
  );
  if (rows.length === 0) return;

  const accounts: ResetAccount[] = [];
  for (const r of rows) {
    const token = randomBytes(32).toString("base64url");
    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, NOW() + make_interval(mins => $3))`,
      [r.id, createHash("sha256").update(token).digest("hex"), TOKEN_TTL_MINUTES]
    );
    accounts.push({ businessName: r.business_name, code: r.code, username: r.username, token });
  }
  await sendEmail(resetPasswordEmail({ to: emailTrimmed, accounts }));
}

// Kayıtta: bu e-posta ya da telefonla aktif bir firma zaten var mı? Gerçek
// vaka (2026-12-06): müşteri kaydoldu, Firma Kodunu bilmediği için 3 dk sonra
// e-postayı da yanlış yazarak ikinci hesap açtı. Varsa yeni hesap açılmaz;
// kurtarma maili firmanın KAYITLI yönetici e-posta(lar)ına gider — formda
// yazılan adrese değil (başkasının telefonunu yazan, onun Firma Kodunu
// kendine getiremesin).
// Telefon rakamlarının son 10 hanesiyle karşılaştırılır (eski/elle açılmış
// firmalarda biçim farklı olabilir). Pasif firmalar sayılmaz.
export async function findExistingSignup(
  emailTrimmed: string,
  normalizedPhone: string
): Promise<{ exists: boolean; recipients: string[] }> {
  const phone10 = normalizedPhone.replace(/\D/g, "").slice(-10);
  const { rows } = await pool.query<{ username: string | null }>(
    `WITH matched AS (
       SELECT t.id FROM tenants t
       WHERE t.is_active AND NOT t.is_platform
         AND (LOWER(t.contact_email) = LOWER($1)
              OR RIGHT(regexp_replace(COALESCE(t.contact_phone, ''), '\\D', '', 'g'), 10) = $2)
       UNION
       SELECT u.tenant_id FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.is_active AND t.is_active AND NOT t.is_platform AND u.role <> 'super_admin'
         AND LOWER(u.username) = LOWER($1)
     )
     SELECT DISTINCT LOWER(u.username) AS username
     FROM matched m
     LEFT JOIN users u ON u.tenant_id = m.id AND u.is_active AND u.role = 'admin' AND u.username LIKE '%@%'`,
    [emailTrimmed, phone10]
  );
  const recipients = rows.map((r) => r.username).filter((u): u is string => !!u).slice(0, 5);
  return { exists: rows.length > 0, recipients };
}
