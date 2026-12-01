import { NextRequest, NextResponse, after } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import pool from "@/lib/db";
import { sendEmail } from "@/lib/email/send";
import { isValidEmail } from "@/lib/email/validate";
import { resetPasswordEmail, type ResetAccount } from "@/lib/email/templates";
import { forgotPasswordPerEmailRateLimit, isRateLimited } from "@/lib/rateLimit";
import { verifyTurnstile } from "@/lib/turnstile";
import { getClientIp } from "@/lib/clientIp";
import { invalidBody, readJson } from "@/lib/apiBody";

const TOKEN_TTL_MINUTES = 60;

// Giriş sayfasındaki "Şifremi unuttum". Yalnızca kullanıcı adı bu e-posta
// olan hesaplarla eşleşir (/kayit'ta kullanıcı adı e-postadır). Firmanın
// iletişim e-postasıyla eşleştirme BİLİNÇLİ olarak yok: onu Genel Ayarlar'dan
// her Yönetici değiştirebilir — ikinci bir Yönetici kendi adresini yazıp ana
// yöneticinin şifresini sıfırlayabilirdi (ana admin başka kullanıcı
// tarafından değiştirilemez kuralını delerdi, bkz. api/users/[id]). Kullanıcı
// adı e-posta olmayan hesaplar: personeli Yönetici sıfırlar, eski firmaların
// yöneticisi bize yazar.
// Her hesaba ayrı link, hepsi tek mailde — Firma Kodu da yazar.
// Cevap her zaman aynı ve mail yanıttan SONRA gider (after) — ne içerikten ne
// süreden hangi e-postanın kayıtlı olduğu anlaşılsın. Hız sınırı: IP başına
// src/middleware.ts, e-posta başına burada (farklı IP'lerden birinin kutusunu
// doldurmaya karşı).
export async function POST(request: NextRequest) {
  const ok = NextResponse.json({ success: true });
  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { email, turnstileToken } = reqBody;
    const emailTrimmed = String(email ?? "").trim();
    if (!isValidEmail(emailTrimmed)) {
      return NextResponse.json({ error: "Geçerli bir e-posta adresi girin." }, { status: 400 });
    }

    if (!(await verifyTurnstile(turnstileToken, getClientIp(request)))) {
      return NextResponse.json({ error: "Güvenlik doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin." }, { status: 400 });
    }

    after(() => sendResetMail(emailTrimmed).catch((err) => console.error(err)));
    return ok;
  } catch (error) {
    console.error(error);
    return ok;
  }
}

async function sendResetMail(emailTrimmed: string): Promise<void> {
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
