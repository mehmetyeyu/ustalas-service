// İşlem e-postaları (hoş geldin, şifre sıfırlama) Resend üzerinden gider —
// SDK yerine doğrudan REST (tek uç, bağımlılık gereksiz).
// Ortam değişkenleri: RESEND_API_KEY ve RESEND_EMAIL_DOMAIN (ikisini de Vercel'in
// Resend entegrasyonu ekler; alan adı Resend'de doğrulanmış olmalı) — gönderen
// "Elevire <no-reply@<alan adı>>". EMAIL_FROM verilirse onun yerine kullanılır.
// Anahtar ya da gönderen yoksa mail atlanır ve loglanır — yerelde/önizlemede
// akış kırılmasın.
function sender(): string | null {
  if (process.env.EMAIL_FROM) return process.env.EMAIL_FROM;
  const domain = process.env.RESEND_EMAIL_DOMAIN?.trim();
  return domain ? `Elevire <no-reply@${domain}>` : null;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export async function sendEmail(msg: EmailMessage): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  const from = sender();
  if (!apiKey || !from) {
    console.warn(`E-posta atlandı (RESEND_API_KEY ya da RESEND_EMAIL_DOMAIN/EMAIL_FROM tanımlı değil): "${msg.subject}"`);
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, html: msg.html, text: msg.text }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      console.error(`E-posta gönderilemedi (${res.status}): ${await res.text().catch(() => "")}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error("E-posta gönderilemedi:", err);
    return false;
  }
}
