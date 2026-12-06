import { NextRequest, NextResponse, after } from "next/server";
import { signToken } from "@/lib/auth";
import { provisionTenant } from "@/lib/provisionTenant";
import { normalizeTurkishPhone } from "@/lib/phone";
import { randomBytes } from "node:crypto";
import { UNNAMED_BUSINESS } from "@/lib/businessName";
import { sendEmail } from "@/lib/email/send";
import { isValidEmail, PASSWORD_MAX_LENGTH } from "@/lib/email/validate";
import { welcomeEmail } from "@/lib/email/templates";
import { verifyTurnstile } from "@/lib/turnstile";
import { getClientIp } from "@/lib/clientIp";
import { invalidBody, readJson } from "@/lib/apiBody";
import { findExistingSignup, sendAccountRecoveryMail } from "@/lib/accountRecovery";


// Elevire landing'deki "Ücretsiz Hesap Oluştur" (bkz. src/app/kayit/page.tsx)
// — kendi kendine kayıt, auth gerektirmeyen public bir uç (src/app/api/public/
// randevu/ ile aynı konvansiyon). Aynı e-posta/telefonla ikinci hesap açılmaz
// (bkz. findExistingSignup). E-posta/telefon doğrulaması YOK, captcha/
// rate-limit YOK — düşük trafikli ilk sürüm için bilinçli olarak kapsam dışı
// bırakıldı (bkz. plan). Kullanıcı adı olarak e-posta kullanılır — yeni
// tenant'ta başka kullanıcı olmadığından çakışma imkânsız.
const EXISTING_ACCOUNT_MESSAGE =
  "Bu e-posta veya telefonla açılmış bir hesabınız zaten var. Firma Kodunuz ve şifre yenileme bağlantınız hesabın kayıtlı e-posta adresine gönderildi.";

export async function POST(request: NextRequest) {
  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { email, phone, password, acceptedPrivacyPolicy, turnstileToken } = reqBody;

    const emailTrimmed = String(email ?? "").trim();
    const phoneTrimmed = String(phone ?? "").trim();
    const passwordStr = String(password ?? "");

    if (!emailTrimmed || !phoneTrimmed || !passwordStr) {
      return NextResponse.json({ error: "Tüm alanlar zorunludur." }, { status: 400 });
    }
    // Client-side checkbox tek başına yeterli değil — hukuki kanıt amaçlı
    // burada da zorunlu kılınır (bkz. database/schema.sql notu).
    if (acceptedPrivacyPolicy !== true) {
      return NextResponse.json({ error: "Devam etmek için Gizlilik Sözleşmesi'ni kabul etmeniz gerekiyor." }, { status: 400 });
    }
    if (!isValidEmail(emailTrimmed)) {
      return NextResponse.json({ error: "Geçersiz e-posta adresi." }, { status: 400 });
    }
    // E-posta kullanıcı adı olur — users.username VARCHAR(50).
    if (emailTrimmed.length > 50) {
      return NextResponse.json({ error: "E-posta adresi en fazla 50 karakter olabilir." }, { status: 400 });
    }
    const normalizedPhone = normalizeTurkishPhone(phoneTrimmed);
    if (!normalizedPhone) {
      return NextResponse.json({ error: "Geçersiz telefon numarası." }, { status: 400 });
    }
    if (passwordStr.length < 6) {
      return NextResponse.json({ error: "Şifre en az 6 karakter olmalıdır." }, { status: 400 });
    }
    if (passwordStr.length > PASSWORD_MAX_LENGTH) {
      return NextResponse.json({ error: `Şifre en fazla ${PASSWORD_MAX_LENGTH} karakter olabilir.` }, { status: 400 });
    }

    // Bot koruması en son, tüm ucuz kontrollerden sonra (Cloudflare'a gidiş-dönüş).
    if (!(await verifyTurnstile(turnstileToken, getClientIp(request)))) {
      return NextResponse.json({ error: "Güvenlik doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin." }, { status: 400 });
    }

    // Mükerrer hesap: bu e-posta/telefonla aktif bir firma varsa yenisi
    // açılmaz, Firma Kodu + şifre linki kayıtlı adrese gider (bkz.
    // src/lib/accountRecovery.ts). Turnstile'dan SONRA — captcha'sız bir
    // "bu numara kayıtlı mı" sorgu ucu olmasın.
    const existing = await findExistingSignup(emailTrimmed, normalizedPhone);
    if (existing.exists) {
      after(async () => {
        for (const to of existing.recipients) await sendAccountRecoveryMail(to).catch((err) => console.error(err));
      });
      return NextResponse.json({ error: EXISTING_ACCOUNT_MESSAGE, existingAccount: true }, { status: 409 });
    }

    // İşletme Adı kayıtta sorulmaz, panelden girilir (bkz. src/lib/businessName.ts).
    // Slug geçici addan türetilirse herkes "adsiz-isletme-N" alır — firma
    // sayısını belli eden, tahmin edilebilir bir randevu adresi; rastgele verilir
    // (Randevu Ayarları'ndaki "yeniden oluştur" ile aynı biçim).
    const result = await provisionTenant({
      tenantName: UNNAMED_BUSINESS,
      slug: randomBytes(8).toString("hex"),
      adminUsername: emailTrimmed,
      adminPassword: passwordStr,
      contactEmail: emailTrimmed,
      contactPhone: normalizedPhone,
      startTrial: true,
      acceptedPrivacyPolicy: true,
    });

    // Hoş geldin maili: Firma Kodu yalnızca Genel Ayarlar'da yazıyor, ikinci
    // girişte sorulduğunda müşteri bilmiyordu. Cevabı geciktirmesin diye
    // yanıttan sonra gönderilir; başarısızsa kayıt yine geçerli (log'da kalır).
    after(() => sendEmail(welcomeEmail({ to: emailTrimmed, code: result.code, username: emailTrimmed })));

    // Kayıt sonrası otomatik giriş — bkz. src/app/api/auth/login/route.ts'teki
    // AYNI signToken/cookie deseni. Yeni tenant'ın tek kullanıcısı her zaman
    // role: 'admin' (provisionTenant'ta sabit).
    const token = await signToken({
      userId: result.adminUserId,
      username: emailTrimmed,
      role: "admin",
    });

    const response = NextResponse.json({ success: true });
    response.cookies.set("auth_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 12,
      path: "/",
    });
    return response;
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "Kayıt tamamlanamadı, lütfen tekrar deneyin." }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Sunucu hatası.";
    console.error(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
