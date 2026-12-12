import { findHeaderRow, normalizeHeader, parseDateCell, toNumber } from "@/lib/excelParsing";
export { chunk } from "@/lib/excelParsing";

export interface ParsedOrderLine {
  service_name: string;
  quantity: number;
  unit_price: number;
  cost_price: number;
  supplier: string | null;
  stock_code: string | null;
  size_desc: string | null;
  payment_type: string | null;
}

export interface ParsedOrder {
  import_ref: string;
  date: string;
  plate: string;
  customer_name: string | null;
  payment_type: string | null;
  notes: string | null;
  // Yalnızca kaynak dosyada "Sipariş No" sütunu VE değeri doluysa set edilir —
  // firma Genel Ayarlar'dan elle numara girişini açmamışsa (veya bu geçmiş
  // satırda numara bilinmiyorsa) null kalır, o zaman içe aktarılan sipariş
  // her yerde olduğu gibi otomatik #id ile görünür (bkz. database/schema.sql
  // custom_order_no notu — sunucu tarafı da ayrıca doğrular, /api/orders/import).
  custom_order_no: string | null;
  lines: ParsedOrderLine[];
}

// Muhasebe programındaki bazı satırlarda Ödeme Şekli hücresine doğrudan bir
// tedarikçi adı yazılmış olabilir (ör. "FB Lastik") — bilinen (Genel
// Ayarlar'daki ödeme şekilleri listesindeki, "Mail Order" hariç) sabit ödeme
// tiplerinden biri değilse ve zaten " Mail Order" ile bitmiyorsa, "<Tedarikçi>
// Mail Order" anlamına geldiği kabul edilip öyle normalize edilir.
function normalizePaymentType(raw: string, flatTypes: Set<string>): string {
  if (!raw || flatTypes.has(raw) || raw.endsWith(" Mail Order")) return raw;
  return `${raw} Mail Order`;
}

const HEADER_MAP: Record<string, string> = {
  "tarih": "date",
  "müşteri": "customer_name",
  "plaka": "plate",
  "yapılan işlem": "service_name",
  "tedarikçi": "supplier",
  "stok kodu": "stock_code",
  "ebat": "size_desc",
  "adet": "quantity",
  "tutar": "amount",
  "maliyet": "cost_price",
  "ödeme şekli": "payment_type",
  "açıklama": "note",
  "sipariş no": "custom_order_no",
};

function toText(val: unknown): string {
  return val == null ? "" : String(val).trim();
}

// Veritabanı sütun sınırları (orders/order_services/services) — aşan değer
// tüm partiyi "Sunucu hatası" ile düşürmesin diye kırpılır.
function clip(val: string, max: number): string {
  return val.length > max ? val.slice(0, max).trim() : val;
}

// Şablondaki örnek satır (bkz. api/orders/import/template) silinmeden
// yüklenirse sipariş olarak açılmaz.
export const ORDER_EXAMPLE_PLATE = "00ORNEK00";

// orders.import_ref en fazla 150 karakter. Kısa anahtarlar eskisi gibi düz
// metin kalır (daha önce aktarılmış dosyalar yeniden yüklenince yine
// tanınsın); çok uzun anahtar (uzun müşteri adı) sabit bir özetle kısaltılır.
const IMPORT_REF_PREFIX = "satis-listesi:";
function importRef(groupKey: string): string {
  const ref = `${IMPORT_REF_PREFIX}${groupKey}`;
  if (ref.length <= 150) return ref;
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < groupKey.length; i++) {
    const c = groupKey.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hash = (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  return `${ref.slice(0, 150 - 17)}#${hash}`;
}

// Genel/anonim satırlar (ör. "Perakende Müşteri" + "34??" gibi belirsiz plaka) aynı
// gün içinde birden çok farklı, birbiriyle ilgisiz işlemi temsil edebilir — bunlar
// tek siparişte gruplanmaz, her satır kendi başına bir sipariş olur.
function isAnonymous(customerName: string, plate: string): boolean {
  const custNorm = customerName.toLocaleLowerCase("tr-TR");
  if (!custNorm || custNorm === "perakende müşteri") return true;
  if (!plate || plate.includes("?")) return true;
  return false;
}

// XLSX.utils.sheet_to_json(sheet, { header: 1 }) çıktısını alır. paymentTypes,
// Genel Ayarlar'daki ödeme şekilleri listesidir ("Mail Order" dahil) —
// normalizasyon için "Mail Order" hariç geri kalanı kullanılır.
export function parseOrderRows(
  rows: unknown[][],
  paymentTypes: string[]
): { orders: ParsedOrder[]; skipped: number } {
  if (rows.length === 0) return { orders: [], skipped: 0 };

  const flatPaymentTypes = new Set(paymentTypes.filter((t) => t !== "Mail Order"));

  // Başlık satırı ilk satırda olmayabilir (üstte rapor başlığı olan dosyalar).
  rows = rows.slice(findHeaderRow(rows, HEADER_MAP, ["date", "plate"]));
  const headerRow = rows[0] as unknown[];
  const colIndex: Record<string, number> = {};
  headerRow.forEach((h, i) => {
    const key = HEADER_MAP[normalizeHeader(h)];
    if (key && colIndex[key] === undefined) colIndex[key] = i;
  });

  if (colIndex.date === undefined || colIndex.plate === undefined) {
    throw new Error('"Tarih" ve/veya "Plaka" sütunu bulunamadı — Şablon İndir ile gelen başlıkları kullanın.');
  }

  const groups = new Map<string, ParsedOrder>();
  let skipped = 0;

  for (let rowIdx = 0; rowIdx < rows.length - 1; rowIdx++) {
    const r = rows[rowIdx + 1] as unknown[];
    const isBlank = r.every((c) => c === null || c === undefined || c === "");
    if (isBlank) continue;

    // Tarih Excel tarihi (seri sayı) ya da "12.11.2026" gibi metin olabilir.
    const date = colIndex.date !== undefined ? parseDateCell(r[colIndex.date]) : null;
    const plate = colIndex.plate !== undefined ? clip(toText(r[colIndex.plate]), 20) : "";
    const customerName = colIndex.customer_name !== undefined ? clip(toText(r[colIndex.customer_name]), 100) : "";
    const serviceName = colIndex.service_name !== undefined ? clip(toText(r[colIndex.service_name]), 100) : "";
    const amount = colIndex.amount !== undefined ? toNumber(r[colIndex.amount]) : 0;

    if (plate.replace(/\s+/g, "").toLocaleUpperCase("tr-TR") === ORDER_EXAMPLE_PLATE) continue;
    if (!date || !serviceName) { skipped++; continue; }

    const anonymous = isAnonymous(customerName, plate);
    const groupKey = anonymous
      ? `anon:${date}|${customerName}|${plate}|${rowIdx}`
      : `named:${date}|${customerName.toLocaleLowerCase("tr-TR")}|${plate.toLocaleLowerCase("tr-TR")}`;

    const note = colIndex.note !== undefined ? toText(r[colIndex.note]) : "";
    const paymentType = normalizePaymentType(colIndex.payment_type !== undefined ? toText(r[colIndex.payment_type]) : "", flatPaymentTypes);

    let order = groups.get(groupKey);
    if (!order) {
      order = {
        import_ref: importRef(groupKey),
        date,
        plate: plate || "??",
        customer_name: customerName || null,
        payment_type: null,
        notes: null,
        custom_order_no: colIndex.custom_order_no !== undefined ? clip(toText(r[colIndex.custom_order_no]), 50) || null : null,
        lines: [],
      };
      groups.set(groupKey, order);
    }

    if (note) {
      order.notes = order.notes ? `${order.notes}; ${note}` : note;
    }

    order.lines.push({
      service_name: serviceName,
      quantity: Math.round(toNumber(colIndex.quantity !== undefined ? r[colIndex.quantity] : 1)) || 1,
      unit_price: amount,
      cost_price: colIndex.cost_price !== undefined ? toNumber(r[colIndex.cost_price]) : 0,
      supplier: colIndex.supplier !== undefined ? clip(toText(r[colIndex.supplier]), 100) || null : null,
      stock_code: colIndex.stock_code !== undefined ? clip(toText(r[colIndex.stock_code]), 50) || null : null,
      size_desc: colIndex.size_desc !== undefined ? clip(toText(r[colIndex.size_desc]), 100) || null : null,
      payment_type: paymentType || null,
    });
  }

  // Sipariş seviyesindeki payment_type bir özet değeridir: tüm satırlar aynı
  // ödeme tipini kullanıyorsa o değer, karışıksa 'Karışık' olarak işaretlenir.
  // Asıl ödeme bilgisi satır (order_services.payment_type) seviyesinde tutulur.
  for (const order of Array.from(groups.values())) {
    const distinct = Array.from(new Set(order.lines.map((l) => l.payment_type).filter((p): p is string => !!p)));
    order.payment_type = distinct.length === 1 ? distinct[0] : distinct.length > 1 ? "Karışık" : null;
  }

  return { orders: Array.from(groups.values()), skipped };
}
