// Ön muhasebe Faz 1 — tedarikçi kartı, alış faturası ve tedarikçiye ödemenin
// saf doğrulama/hesap mantığı (DB'ye dokunmaz; bkz. docs/on-muhasebe-tasarim.md).
// Sunucu tarafı: src/lib/purchasesServer.ts.
import { asObject, parseAmount, parseDbId } from "./apiInput";
import { isValidEmail } from "@/lib/email/validate";
import { normalizeTurkishPhone } from "@/lib/phone";
import { classifyTaxId, normalizeTaxId } from "@/lib/taxId";
import { isValidIban, normalizeIban } from "./employees";
import { MAIL_ORDER_SUFFIX } from "./paymentTypes";

export class PurchaseInputError extends Error {
  constructor(public messages: string[]) {
    super(messages[0]);
    this.name = "PurchaseInputError";
  }
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n: number) => Math.round(n * 100) / 100;

function optText(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s ? s : null;
}

export function validDate(v: string): boolean {
  if (!ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export function normalizeInvoiceNo(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  return s ? s : null;
}

// Stok sütunu INT; tek satırda makul üst sınır.
export const MAX_STOCK_LINE_QTY = 100000;

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// --- Tedarikçi kartı ---------------------------------------------------------

export interface SupplierInput {
  name: string;
  taxNo: string | null;
  taxOffice: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  iban: string | null;
  contactName: string | null;
  paymentTermDays: number | null;
  note: string | null;
}

// POST/PATCH /api/suppliers. Hataları birlikte toplar.
export function validateSupplierInput(raw: unknown): SupplierInput {
  const body = asObject(raw);
  const errors: string[] = [];
  const name = String(body.name ?? "").trim();
  if (!name) errors.push("Tedarikçi adı zorunludur.");
  else if (name.length > 100) errors.push("Tedarikçi adı en fazla 100 karakter olabilir.");
  const taxRaw = optText(body.tax_no);
  const taxNo = taxRaw ? normalizeTaxId(taxRaw) : null;
  if (taxNo && !classifyTaxId(taxNo)) errors.push("VKN / TCKN geçersiz.");
  const taxOffice = optText(body.tax_office);
  if (taxOffice && taxOffice.length > 100) errors.push("Vergi dairesi en fazla 100 karakter olabilir.");
  const phoneRaw = optText(body.phone);
  const phone = phoneRaw ? normalizeTurkishPhone(phoneRaw) : null;
  if (phoneRaw && !phone) errors.push("Telefon numarası geçersiz.");
  const email = optText(body.email)?.toLowerCase() ?? null;
  if (email && !isValidEmail(email)) errors.push("E-posta adresi geçersiz.");
  const address = optText(body.address);
  if (address && address.length > 500) errors.push("Adres en fazla 500 karakter olabilir.");
  const ibanRaw = optText(body.iban);
  const iban = ibanRaw ? normalizeIban(ibanRaw) : null;
  if (iban && !isValidIban(iban)) errors.push("IBAN geçersiz.");
  const contactName = optText(body.contact_name);
  if (contactName && contactName.length > 100) errors.push("Yetkili adı en fazla 100 karakter olabilir.");
  let paymentTermDays: number | null = null;
  if (optText(body.payment_term_days) !== null) {
    const n = Number(body.payment_term_days);
    if (!Number.isInteger(n) || n < 0 || n > 365) errors.push("Vade günü 0 ile 365 arasında olmalı.");
    else paymentTermDays = n;
  }
  const note = optText(body.note);
  if (note && note.length > 2000) errors.push("Not en fazla 2000 karakter olabilir.");
  if (errors.length) throw new PurchaseInputError(errors);
  return { name, taxNo, taxOffice, phone, email, address, iban, contactName, paymentTermDays, note };
}

// --- Alış faturası -----------------------------------------------------------

export const VAT_RATES = [20, 10, 1, 0] as const;
export type VatRate = (typeof VAT_RATES)[number];
const isVat = (n: number): n is VatRate => (VAT_RATES as readonly number[]).includes(n);

export const DEFAULT_PURCHASE_EXPENSE_CATEGORY = "Alış faturası";

export interface BillLineInput {
  description: string;
  productId: number | null; // seçilmişse stoğa girer
  quantity: number;
  unitPrice: number; // KDV hariç
  vatRate: VatRate;
  expenseCategory: string | null; // stok dışı satırda masraf kategorisi
  lineNet: number;
  lineVat: number;
}

export interface BillInput {
  supplierId: number | null;
  supplierName: string | null; // supplierId yoksa bu adla bulunur/açılır
  mode: "kalemli" | "hizli";
  invoiceNo: string | null;
  issueDate: string;
  dueDate: string | null; // null → tedarikçinin vade günü (yoksa fatura tarihi)
  description: string | null;
  lines: BillLineInput[];
  expenseCategory: string | null; // hızlı faturada
  netTotal: number;
  vatTotal: number;
  grossTotal: number;
  paidNow: { paymentType: string; kasaId: number | null } | null;
}

export const MAX_BILL_LINES = 100;

// Satır tutarı: KDV hariç net = miktar × birim fiyat, KDV = net × oran.
export function lineAmounts(quantity: number, unitPrice: number, vatRate: number): { net: number; vat: number } {
  const net = round2(quantity * unitPrice);
  return { net, vat: round2((net * vatRate) / 100) };
}

// Stoğa yazılan birim maliyet KDV DAHİL: sipariş tutarları KDV dahil olduğundan
// kâr (ciro − maliyet) aynı tabanda kalır (bkz. schema.sql purchase_bill_lines).
export function stockUnitCost(unitPrice: number, vatRate: number): number {
  return round2(unitPrice * (1 + vatRate / 100));
}

export function validateBillInput(raw: unknown, paymentOptions: string[], today: string): BillInput {
  const body = asObject(raw);
  const errors: string[] = [];
  const supplierId = body.supplier_id != null && body.supplier_id !== "" ? parseDbId(body.supplier_id) : null;
  if (body.supplier_id != null && body.supplier_id !== "" && supplierId === null) errors.push("Tedarikçi geçersiz.");
  const supplierName = optText(body.supplier_name);
  if (!supplierId && !supplierName) errors.push("Tedarikçi seçilmeli.");
  if (supplierName && supplierName.length > 100) errors.push("Tedarikçi adı en fazla 100 karakter olabilir.");
  const mode = body.mode === "hizli" ? "hizli" : body.mode === "kalemli" ? "kalemli" : null;
  if (!mode) errors.push("Fatura türü geçersiz.");
  // Aynı faturanın "ald 001" / "ALD001" diye iki kez girilmesin: boşluksuz,
  // büyük harf (GİB numaraları ASCII harf + rakam).
  const invoiceNo = normalizeInvoiceNo(body.invoice_no);
  if (invoiceNo && invoiceNo.length > 40) errors.push("Fatura numarası en fazla 40 karakter olabilir.");
  const issueDate = optText(body.issue_date) ?? today;
  if (!validDate(issueDate)) errors.push("Fatura tarihi geçersiz.");
  else if (issueDate > today) errors.push("Fatura tarihi bugünden sonra olamaz.");
  const dueDate = optText(body.due_date);
  if (dueDate && !validDate(dueDate)) errors.push("Vade tarihi geçersiz.");
  else if (dueDate && validDate(issueDate) && dueDate < issueDate) errors.push("Vade, fatura tarihinden önce olamaz.");
  const description = optText(body.description);
  if (description && description.length > 500) errors.push("Açıklama en fazla 500 karakter olabilir.");

  const lines: BillLineInput[] = [];
  let expenseCategory: string | null = null;
  let netTotal = 0;
  let vatTotal = 0;
  let grossTotal = 0;
  if (mode === "kalemli") {
    const rawLines = Array.isArray(body.lines) ? body.lines : [];
    if (rawLines.length === 0) errors.push("En az bir satır girilmeli.");
    if (rawLines.length > MAX_BILL_LINES) errors.push(`Bir faturada en fazla ${MAX_BILL_LINES} satır olabilir.`);
    rawLines.slice(0, MAX_BILL_LINES).forEach((rl: unknown, i: number) => {
      const l = asObject(rl);
      const n = i + 1;
      const desc = String(l.description ?? "").trim();
      if (!desc) errors.push(`${n}. satır: ürün/hizmet adı girilmeli.`);
      else if (desc.length > 200) errors.push(`${n}. satır: ad en fazla 200 karakter olabilir.`);
      const productId = l.product_id != null && l.product_id !== "" ? parseDbId(l.product_id) : null;
      if (l.product_id != null && l.product_id !== "" && productId === null) errors.push(`${n}. satır: ürün geçersiz.`);
      const quantity = parseAmount(l.quantity);
      if (quantity === null) errors.push(`${n}. satır: miktar sıfırdan büyük olmalı.`);
      else if (productId && !Number.isInteger(quantity)) errors.push(`${n}. satır: stoğa giren miktar tam sayı olmalı.`);
      else if (productId && quantity > MAX_STOCK_LINE_QTY) errors.push(`${n}. satır: stoğa giren miktar en fazla ${MAX_STOCK_LINE_QTY.toLocaleString("tr-TR")} olabilir.`);
      const unitRaw = Number(l.unit_price);
      const unitPrice = l.unit_price === "" || l.unit_price == null ? NaN : Math.round(unitRaw * 100) / 100;
      if (!Number.isFinite(unitPrice) || unitPrice < 0 || unitPrice >= 1e10) errors.push(`${n}. satır: birim fiyat geçersiz.`);
      const vat = Number(l.vat_rate);
      if (!isVat(vat)) errors.push(`${n}. satır: KDV oranı %20, %10, %1 veya %0 olmalı.`);
      const cat = productId ? null : optText(l.expense_category) ?? DEFAULT_PURCHASE_EXPENSE_CATEGORY;
      if (cat && cat.length > 100) errors.push(`${n}. satır: masraf kategorisi en fazla 100 karakter olabilir.`);
      if (quantity !== null && Number.isFinite(unitPrice) && unitPrice >= 0 && isVat(vat)) {
        const a = lineAmounts(quantity, unitPrice, vat);
        lines.push({ description: desc, productId, quantity, unitPrice, vatRate: vat, expenseCategory: cat, lineNet: a.net, lineVat: a.vat });
        netTotal += a.net;
        vatTotal += a.vat;
      }
    });
    netTotal = round2(netTotal);
    vatTotal = round2(vatTotal);
    grossTotal = round2(netTotal + vatTotal);
  } else if (mode === "hizli") {
    const gross = parseAmount(body.gross_total);
    if (gross === null) errors.push("Toplam tutar (KDV dahil) sıfırdan büyük olmalı.");
    const vatRaw = optText(body.vat_total);
    const vat = vatRaw === null ? 0 : Math.round(Number(vatRaw) * 100) / 100;
    if (!Number.isFinite(vat) || vat < 0) errors.push("KDV tutarı geçersiz.");
    else if (gross !== null && vat >= gross) errors.push("KDV tutarı toplamdan küçük olmalı.");
    expenseCategory = optText(body.expense_category) ?? DEFAULT_PURCHASE_EXPENSE_CATEGORY;
    if (expenseCategory.length > 100) errors.push("Masraf kategorisi en fazla 100 karakter olabilir.");
    if (gross !== null && Number.isFinite(vat) && vat >= 0 && vat < gross) {
      grossTotal = gross;
      vatTotal = vat;
      netTotal = round2(gross - vat);
    }
  }
  if (mode && !errors.length && grossTotal <= 0) errors.push("Fatura toplamı sıfırdan büyük olmalı.");
  if (grossTotal >= 1e10) errors.push("Fatura toplamı çok büyük.");

  let paidNow: BillInput["paidNow"] = null;
  const paid = body.paid_now != null ? asObject(body.paid_now) : null;
  if (paid) {
    const paymentType = String(paid.payment_type ?? "").trim();
    if (!paymentOptions.includes(paymentType)) errors.push("Ödeme şekli geçersiz.");
    const kasaId = paid.kasa_id != null && paid.kasa_id !== "" ? parseDbId(paid.kasa_id) : null;
    if (paid.kasa_id != null && paid.kasa_id !== "" && kasaId === null) errors.push("Kasa geçersiz.");
    paidNow = { paymentType, kasaId };
  }

  if (errors.length) throw new PurchaseInputError(errors);
  return {
    supplierId, supplierName, mode: mode!, invoiceNo, issueDate, dueDate, description, lines,
    expenseCategory, netTotal, vatTotal, grossTotal, paidNow,
  };
}

// --- Tedarikçi carisi: ödeme ve açılış ---------------------------------------

// Tedarikçiye ödeme şekilleri: Genel Ayarlar'daki liste, "Cari" hariç (cariyi
// cariyle kapatmak döngüsel olur). "<Tedarikçi> Mail Order" elle seçilmez:
// siparişte o tedarikçinin POS'undan alınan tahsilat zaten ödeme sayılır
// (bkz. mailOrderPaymentType ve purchasesServer.loadSupplierLedger).
export function supplierPaymentOptions(flatOptions: string[]): string[] {
  return flatOptions.filter((t) => t !== "Cari" && t !== "Mail Order" && !t.endsWith(MAIL_ORDER_SUFFIX));
}

// Siparişte bu tedarikçinin sanal POS'undan çekilen tahsilatın ödeme tipi.
export function mailOrderPaymentType(supplierName: string): string {
  return `${supplierName}${MAIL_ORDER_SUFFIX}`;
}

export type SupplierEntryKind = "ODEME" | "ACILIS";

export interface SupplierEntryInput {
  kind: SupplierEntryKind;
  direction: 1 | -1;
  amount: number;
  entryDate: string;
  dueDate: string | null;
  description: string | null;
  paymentType: string | null;
  kasaId: number | null;
}

// ODEME: tedarikçiye ödeme (kasadan çıkış). ACILIS: cari başlangıcı —
// "borcum var" (+1, vadesiyle) ya da "avans verdim" (−1).
export function validateSupplierEntryInput(raw: unknown, paymentOptions: string[], today: string): SupplierEntryInput {
  const body = asObject(raw);
  const errors: string[] = [];
  const kind = body.kind === "ODEME" || body.kind === "ACILIS" ? body.kind : null;
  if (!kind) errors.push("Kayıt türü geçersiz.");
  const amount = parseAmount(body.amount);
  if (amount === null) errors.push("Tutar sıfırdan büyük olmalı.");
  const entryDate = optText(body.entry_date) ?? today;
  if (!validDate(entryDate)) errors.push("Tarih geçersiz.");
  else if (entryDate > today) errors.push("Tarih bugünden sonra olamaz.");
  const description = optText(body.description);
  if (description && description.length > 500) errors.push("Açıklama en fazla 500 karakter olabilir.");
  let direction: 1 | -1 = -1;
  let dueDate: string | null = null;
  let paymentType: string | null = null;
  let kasaId: number | null = null;
  if (kind === "ODEME") {
    paymentType = String(body.payment_type ?? "").trim();
    if (!paymentOptions.includes(paymentType)) errors.push("Ödeme şekli geçersiz.");
    kasaId = body.kasa_id != null && body.kasa_id !== "" ? parseDbId(body.kasa_id) : null;
    if (body.kasa_id != null && body.kasa_id !== "" && kasaId === null) errors.push("Kasa geçersiz.");
  } else if (kind === "ACILIS") {
    if (body.direction !== 1 && body.direction !== -1) errors.push("Açılış yönü geçersiz.");
    else direction = body.direction;
    if (direction === 1) {
      dueDate = optText(body.due_date);
      if (dueDate && !validDate(dueDate)) errors.push("Vade tarihi geçersiz.");
    }
  }
  if (errors.length) throw new PurchaseInputError(errors);
  return { kind: kind!, direction, amount: amount!, entryDate, dueDate, description, paymentType, kasaId };
}

export const SUPPLIER_ENTRY_LABELS: Record<string, string> = {
  FATURA: "Alış faturası",
  ODEME: "Ödeme",
  ACILIS: "Açılış bakiyesi",
  MAIL_ORDER: "Mail Order tahsilatı",
};
