import { NextResponse } from "next/server";

// İstek gövdesini okur: bozuk JSON ya da nesne/dizi olmayan gövde ("null",
// "5") null döner. Doğrudan `await request.json()` bozuk gövdede SyntaxError
// fırlatıyor ve uçların genel catch'ine düşüp 500 + Sentry kaydı oluyordu.
// Panel her zaman geçerli JSON gönderir; bu yalnızca API'yi doğrudan
// çağıranlar içindir. Kullanım:
//   const body = await readJson(request);
//   if (!body) return invalidBody();
// Dönüş tipi `request.json()` ile aynı serbestlikte (any): mevcut alan
// doğrulamaları değişmeden çalışsın.
export async function readJson(request: Request): Promise<any | null> {
  try {
    const body: unknown = await request.json();
    return body !== null && typeof body === "object" ? body : null;
  } catch {
    return null;
  }
}

export function invalidBody(): NextResponse {
  return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
}

// Dosya yükleme uçları için: içerik tipi multipart/urlencoded değilse
// `request.formData()` TypeError fırlatır (500 olurdu) — null döner.
export async function readForm(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}
