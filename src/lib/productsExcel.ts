import { findHeaderRow, normalizeHeader, parseNumberCell } from "@/lib/excelParsing";
export { chunk } from "@/lib/excelParsing";

// Mevsim tek, kapalı bir liste — Marka/Tedarikçi gibi serbest metin
// DEĞİL (bkz. admin/products sayfasındaki Mevsim filtre dropdown'ı, aynı
// listeyi kullanır). İçe aktarmada bu listenin dışındaki bir değer
// (ör. "Yaz Lastiği" ya da bir yazım hatası) sessizce kaydedilirse Mevsim
// filtresi o satırı bir daha hiç göstermez — validateProductRows bunu
// yüklemeden ÖNCE yakalar.
export const SEASON_OPTIONS = ["Yaz", "Kış", "Dört Mevsim"];

export interface ParsedProductRow {
  code: string;
  brand: string | null;
  size_desc: string | null;
  season: string | null;
  supplier: string | null;
  production_week: number | null; // 1-53 (DOT kodu haftası)
  production_year: number | null; // ör. 2026
  purchase_price: number | null;
  sale_price: number | null;
  stock_qty: number;
  // Konum (raf/depo). Sütun yoksa ya da boşsa konumsuz parti — aynı kod+
  // hafta/yıl farklı konumlarda ayrı partidir (bkz. src/lib/productConflict.ts).
  location: string | null;
  // Üretim Haftası/Yılı hücresi dolu ama anlaşılamadıysa (ör. "00/26") ham
  // değer — satır tarihsiz kaydedilir, validateProductRows kullanıcıyı uyarır.
  // Sunucu bu alanı kullanmaz.
  production_raw?: string;
}

// Şablondaki örnek satır (bkz. api/products/import/template) silinmeden
// yüklenirse ürün olarak eklenmez.
export const PRODUCT_EXAMPLE_CODE = "ORNEK0001";

// products tablosundaki sütun sınırları — aşan değer tüm partiyi "Sunucu
// hatası" ile düşürmesin diye yüklemeden önce yakalanır/kırpılır.
const MAX_CODE = 50;
function clip(val: string, max: number): string | null {
  const v = val.length > max ? val.slice(0, max).trim() : val;
  return v || null;
}

// Envanter sisteminden gelen temel içe aktarma dosyası sadece Kod/Marka/Ebat/Stok
// içerir; Dışa Aktar ise tüm alanları (Model, Mevsim, Üretim Tarihi, fiyatlar)
// da ekler — aynı parser ikisini de (round-trip) okuyabilir, eksik sütunlar
// null/boş bırakılır.
const HEADER_MAP: Record<string, string> = {
  "ürün kodu": "code",
  "kod": "code",
  "stok kodu": "code",
  "malzeme kodu": "code",
  "marka": "brand",
  "ebat": "size_desc",
  "mevsim": "season",
  "tedarikçi": "supplier",
  "üretim tarihi": "production_week_year",
  "üretim haftası/yılı": "production_week_year",
  "üretim haftası / yılı": "production_week_year",
  "alış maliyeti": "purchase_price",
  "alış fiyatı": "purchase_price",
  "satış fiyatı": "sale_price",
  "satış": "sale_price",
  "fiyat": "sale_price",
  "konum": "location",
  "raf": "location",
  "stok miktarı": "stock_qty",
  "stok": "stock_qty",
  "stok adedi": "stock_qty",
  "miktar": "stock_qty",
  "adet": "stock_qty",
};

// Fiyatlar "3.040,50 TL" gibi metin olarak da gelebilir (bkz. parseNumberCell).
// numeric(12,2) sınırını aşan/negatif değer anlamsızdır → boş.
function toPrice(val: unknown): number | null {
  const n = parseNumberCell(val);
  return n == null || n < 0 || n >= 1e10 ? null : Math.round(n * 100) / 100;
}

function toText(val: unknown): string {
  return val == null ? "" : String(val).trim();
}

function isoWeek(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

// "26" gibi 2 haneli bir yıl her zaman "2026" anlamına gelir (DOT kodu kısa
// yıl biçimi) — parti kimliğinin (kod+hafta+yıl+tedarikçi) tutarlı kalması
// için hem içe aktarmada hem de elle girişte (Yeni Ürün/Parti, Düzenle) aynı
// normalize kuralı uygulanır.
export function normalizeYear(year: number): number {
  return year < 100 ? year + 2000 : year;
}

// Üretim Haftası/Yılı "10/26" (Hafta/Yıl, DOT kodu biçimi) metni olarak girilir —
// takvim tarihi değildir. Excel bazen bu metni otomatik tarihe çevirebildiğinden
// (seri sayı olarak gelirse) o durumda da hafta/yıl seri tarihten türetilir.
export function parseWeekYear(val: unknown): { week: number | null; year: number | null } {
  if (val == null || val === "") return { week: null, year: null };
  if (typeof val === "number") {
    const ms = Math.round((val - 25569) * 86400 * 1000);
    const d = new Date(ms);
    if (!isNaN(d.getTime()) && val > 1000) {
      return { week: isoWeek(d), year: d.getUTCFullYear() };
    }
    return { week: null, year: null };
  }
  const str = String(val).trim();
  if (!str) return { week: null, year: null };
  const m = str.match(/^(\d{1,2})\s*[/\-.]\s*(\d{2,4})$/);
  if (!m) return { week: null, year: null };
  const week = parseInt(m[1], 10);
  const year = normalizeYear(parseInt(m[2], 10));
  return week >= 1 && week <= 53 ? { week, year } : { week: null, year: null };
}

// XLSX.read/sheet_to_json result — kept loose to avoid importing the "xlsx"
// types here (callers pass their own XLSX module in, browser or Node).
// errors: yüklemeyi durduran satırlar (ör. 50 karakterden uzun ürün kodu —
// kırpılırsa iki farklı ürün birleşebilirdi); çağıran hiçbir satırı yüklemez.
export function parseProductRows(
  rows: unknown[][]
): { rows: ParsedProductRow[]; skipped: number; errors: string[] } {
  if (rows.length === 0) return { rows: [], skipped: 0, errors: [] };

  // Başlık satırı ilk satırda olmayabilir (üstte rapor başlığı olan dosyalar).
  const headerIdx = findHeaderRow(rows, HEADER_MAP, ["code"]);
  const headerRow = rows[headerIdx] as unknown[];
  const colIndex: Record<string, number> = {};
  headerRow.forEach((h, i) => {
    const key = HEADER_MAP[normalizeHeader(h)];
    if (key && colIndex[key] === undefined) colIndex[key] = i;
  });

  if (colIndex.code === undefined) {
    throw new Error('"Ürün Kodu" sütunu bulunamadı — Şablon İndir ile gelen başlıkları kullanın.');
  }

  const parsed: ParsedProductRow[] = [];
  const errors: string[] = [];
  let skipped = 0;

  rows.slice(headerIdx + 1).forEach((row, idx) => {
    const r = (row ?? []) as unknown[];
    if (!r.some((c) => c !== null && c !== undefined && c !== "")) return;
    const line = headerIdx + idx + 2; // Excel'deki satır numarası
    const get = (k: string) => (colIndex[k] === undefined ? null : r[colIndex[k]]);
    const code = toText(get("code"));
    // Kaynak veride gerçek kodu olmayan kalemler bazen "-" gibi bir dolgu
    // değerle gelir (ör. Mini Stepne kalemleri) — gerçek kod sayılmaz, aynı
    // dolgu değerini paylaşan satırlar birbirinin üzerine yazmasın diye atlanır.
    if (!code || /^[-–—.\s]*$/.test(code)) { skipped++; return; }
    if (code.toLocaleUpperCase("tr-TR") === PRODUCT_EXAMPLE_CODE) return;
    if (code.length > MAX_CODE) {
      errors.push(`Satır ${line}: Ürün Kodu en fazla ${MAX_CODE} karakter olabilir ("${code.slice(0, 30)}…").`);
      return;
    }

    const rawWeekYear = get("production_week_year");
    const { week, year } = parseWeekYear(rawWeekYear);
    const rawText = toText(rawWeekYear);
    const stock = parseNumberCell(get("stock_qty"));

    parsed.push({
      code,
      brand: clip(toText(get("brand")), 100),
      size_desc: clip(toText(get("size_desc")), 100),
      season: clip(toText(get("season")), 30),
      supplier: clip(toText(get("supplier")), 100),
      production_week: week,
      production_year: year,
      purchase_price: toPrice(get("purchase_price")),
      sale_price: toPrice(get("sale_price")),
      stock_qty: stock == null ? 0 : Math.max(-1e9, Math.min(1e9, Math.round(stock))),
      location: clip(toText(get("location")), 50),
      ...(rawText && week == null ? { production_raw: rawText } : {}),
    });
  });

  return { rows: parsed, skipped, errors };
}

export interface ProductRowWarning {
  row: number; // 1-tabanlı, başlık satırı hariç (kullanıcının Excel'de gördüğü veri satırı sırası)
  code: string;
  field: string;
  message: string;
}

// İçe aktarmadan ÖNCE (yüklemeden önce) çağrılır — Excel'in kendisine gömülü
// bir açılır liste/doğrulama koyamadığımızdan (bkz. plan: xlsx community
// sürümü DataValidation yazmayı desteklemiyor), aynı hedefe (kötü veri
// fark edilmeden kaydedilmesin) burada, yükleme öncesi bir kontrolle
// ulaşılıyor. Şimdilik sadece Mevsim kontrol ediliyor — Marka/Tedarikçi
// serbest metin olduğundan "yanlış" bir değer tanımı yok, ama Mevsim kapalı
// bir liste, sistemin geri kalanıyla (filtre dropdown'ı) tutarlı kalması
// gerekiyor. Engelleyici değil — çağıran taraf kullanıcıya gösterip "yine de
// devam et" seçeneği sunabilir.
export function validateProductRows(rows: ParsedProductRow[]): ProductRowWarning[] {
  const warnings: ProductRowWarning[] = [];
  const validSeasons = new Set(SEASON_OPTIONS.map((s) => s.toLocaleLowerCase("tr-TR")));
  rows.forEach((row, i) => {
    if (row.production_raw) {
      warnings.push({
        row: i + 1,
        code: row.code,
        field: "Üretim Haftası/Yılı",
        message: `"${row.production_raw}" anlaşılamadı (ör. 10/26 = 2026'nın 10. haftası) — üretim tarihi olmadan kaydedilecek.`,
      });
    }
    if (row.season && !validSeasons.has(row.season.toLocaleLowerCase("tr-TR"))) {
      warnings.push({
        row: i + 1,
        code: row.code,
        field: "Mevsim",
        message: `"${row.season}" tanınan bir Mevsim değil (beklenen: ${SEASON_OPTIONS.join(", ")}).`,
      });
    }
  });
  return warnings;
}
