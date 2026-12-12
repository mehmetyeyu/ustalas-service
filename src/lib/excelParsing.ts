// Müşteri/Sipariş/Ürün/Depolama Excel içe aktarmalarının hepsinin kullandığı
// genel yardımcılar — tek doğruluk kaynağı.

// Excel başlık hücrelerini HEADER_MAP karşılaştırması için normalize eder
// (baş/son boşluk kırpılır, Türkçe küçük harfe çevrilir, iç boşluklar teke indirilir).
export function normalizeHeader(h: unknown): string {
  return String(h ?? "")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/\s+/g, " ");
}

// Başlık satırı her zaman 1. satırda olmayabilir: başka programlardan alınan
// dosyalarda üstte "STOK LİSTESİ 12.12.2026" gibi bir başlık/boş satır olur.
// İlk 20 satırda, gerekli sütunların hepsini tanıyan İLK satır başlık sayılır;
// bulunamazsa 0 (çağıran "sütun bulunamadı" hatasını verir).
export function findHeaderRow(rows: unknown[][], headerMap: Record<string, string>, required: string[]): number {
  const limit = Math.min(rows.length, 20);
  for (let i = 0; i < limit; i++) {
    const keys = new Set(((rows[i] ?? []) as unknown[]).map((h) => headerMap[normalizeHeader(h)]).filter(Boolean));
    if (required.every((k) => keys.has(k))) return i;
  }
  return 0;
}

// Sayı hücresi → sayı ya da null. Excel hücresi sayıysa olduğu gibi; metin
// olarak girilmişse Türkçe biçimler de anlaşılır: "3.648" → 3648 (binlik
// nokta), "3.040,50 TL" → 3040.5, "1,5" → 1.5, "12 adet" → 12, "₺ 1 250" → 1250.
// Tek nokta + tam 3 hane ("3.648") binlik sayılır; "3.5" / "0.250" ondalık.
// "10/26", "10-12" gibi sayı olmayan metinler null.
export function parseNumberCell(val: unknown): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (val == null || typeof val !== "string") return null;
  // Harfler (TL, adet), para simgeleri ve boşluklar atılır; geriye rakam ve
  // ayırıcıdan başka bir şey kalırsa ("10/26", "10-12") sayı değildir.
  let s = val.replace(/[\p{L}\s₺$€]/gu, "");
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(s)) return null;
  const neg = s.startsWith("-");
  s = s.replace("-", "");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // İkisi de varsa sonda olan ondalık ayırıcıdır.
    const dec = lastDot > lastComma ? "." : ",";
    const thou = dec === "." ? "," : ".";
    s = s.split(thou).join("").replace(dec, ".");
  } else if (lastComma >= 0) {
    s = (s.match(/,/g)!.length > 1) ? s.replace(/,/g, "") : s.replace(",", ".");
  } else if (lastDot >= 0) {
    if (s.match(/\./g)!.length > 1 || /^[1-9]\d{0,2}\.\d{3}$/.test(s)) s = s.replace(/\./g, "");
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return neg ? -n : n;
}

// Boş/geçersiz hücreleri sessizce 0'a düşürür (zorunlu sayısal alanlar için).
export function toNumber(val: unknown): number {
  return parseNumberCell(val) ?? 0;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

// Tarih hücresi → "YYYY-MM-DD" ya da null. Excel seri tarihi (sayı), Date,
// ya da metin: "16.11.2026", "16/11/2026", "16-11-2026", "16.11.26",
// "2026-11-16" (arkasında saat olabilir: "16.11.2026 14:30").
export function parseDateCell(v: unknown): string | null {
  if (v == null || v === "") return null;
  let y: number, m: number, d: number;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    y = v.getFullYear(); m = v.getMonth() + 1; d = v.getDate();
  } else if (typeof v === "number") {
    // 25569 = 1899-12-30 (Excel epoch) ile 1970-01-01 arasındaki gün sayısı.
    if (!Number.isFinite(v) || v < 1) return null;
    const dt = new Date(Math.round((v - 25569) * 86400 * 1000));
    y = dt.getUTCFullYear(); m = dt.getUTCMonth() + 1; d = dt.getUTCDate();
  } else {
    const s = String(v).trim();
    const tr = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})(?:\s.*)?$/);
    const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/);
    if (tr) { d = +tr[1]; m = +tr[2]; y = tr[3].length === 2 ? 2000 + +tr[3] : +tr[3]; }
    else if (iso) { y = +iso[1]; m = +iso[2]; d = +iso[3]; }
    else return null;
  }
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d || y < 1990 || y > 2100) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

// Büyük bir içe aktarma dosyasını, tek seferde çok fazla satırın tek bir
// transaction'da işlenmesini önlemek için sabit boyutlu parçalara böler.
export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
