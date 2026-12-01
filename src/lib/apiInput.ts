// URL'deki kayıt id'si: yalnızca pozitif ve Postgres INT sütununa sığan tam
// sayı — yoksa null (çağıran 404 verir). Sığmayan ya da sayı olmayan değer
// sorguya gitseydi Postgres hatası (500) olurdu ("99999999999", "abc").
export const PG_INT_MAX = 2147483647;

export function parseDbId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= PG_INT_MAX ? n : null;
}

export const NOT_FOUND_BODY = { error: "Kayıt bulunamadı." } as const;

// JSON gövdesi nesne değilse ("null", dizi, sayı) boş nesne — alan alan
// doğrulama anlaşılır hata versin, TypeError ile 500 düşmesin.
export function asObject(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

// Kuruşa yuvarlanmış tutar; 0 < tutar < 1e10 değilse null. Kontrol yuvarlamadan
// SONRA — 0,001 kontrolden geçip 0'a yuvarlanınca DB CHECK'i 500 veriyordu.
export function parseAmount(raw: unknown): number | null {
  if (raw == null || String(raw).trim() === "") return null;
  const n = Math.round(Number(raw) * 100) / 100;
  return Number.isFinite(n) && n > 0 && n < 1e10 ? n : null;
}
