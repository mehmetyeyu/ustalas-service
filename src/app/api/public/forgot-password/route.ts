import { NextRequest, NextResponse, after } from "next/server";
import { isValidEmail } from "@/lib/email/validate";
import { sendAccountRecoveryMail } from "@/lib/accountRecovery";
import { verifyTurnstile } from "@/lib/turnstile";
import { getClientIp } from "@/lib/clientIp";
import { invalidBody, readJson } from "@/lib/apiBody";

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

    after(() => sendAccountRecoveryMail(emailTrimmed).catch((err) => console.error(err)));
    return ok;
  } catch (error) {
    console.error(error);
    return ok;
  }
}
