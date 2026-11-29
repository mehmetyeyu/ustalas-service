// Cloudflare Turnstile (bot koruması) — /kayit ve "şifremi unuttum" formları.
// Tarayıcıdaki kutu bir token üretir, burada Cloudflare'a doğrulatılır.
// Ortam: NEXT_PUBLIC_TURNSTILE_SITE_KEY (kutu) + TURNSTILE_SECRET_KEY (burası).
// Secret yoksa (yerel/önizleme) kontrol atlanır. Cloudflare'a ulaşılamazsa
// istek geçer (fail-open, src/lib/rateLimit.ts ile aynı ilke: koruma katmanı
// kesintisi kaydı durdurmasın; IP hız sınırı yine geçerli). Cloudflare açıkça
// "geçersiz" derse reddedilir.

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstile(token: unknown, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  // Site key derlemede koda gömülür; derlemeye girmediyse formda kutu yoktur —
  // o durumda secret tanımlı olsa bile kontrol edilmez, yoksa kayıt tamamen dururdu.
  if (!secret || !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return true;
  const response = typeof token === "string" ? token : "";
  if (!response || response.length > 2048) return false;
  try {
    const body = new URLSearchParams({ secret, response });
    if (ip && ip !== "bilinmiyor") body.set("remoteip", ip);
    const res = await fetch(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) {
      console.error(`Turnstile doğrulaması yanıt vermedi (${res.status}) — istek geçirildi.`);
      return true;
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.warn("Turnstile reddetti:", data["error-codes"]);
    return data.success === true;
  } catch (err) {
    console.error("Turnstile doğrulamasına ulaşılamadı — istek geçirildi:", err);
    return true;
  }
}
