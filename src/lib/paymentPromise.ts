import { formatCurrency } from "./format";

// Ödeme sözü — müşterinin "ayın 10'unda öderim" dediği tarih (bkz.
// database/schema.sql customers.payment_promise_*). Saf fonksiyonlar: API
// (PUT/DELETE /api/customers/[id]/payment-promise), günlük hatırlatma cron'u
// (src/lib/paymentReminders.ts) ve ekranlar aynı kuralları buradan kullanır.
//
// Bakiye 0'a (ya da alacağa) inince söz "yerine geldi" sayılır — hatırlatma
// gitmez, listede "bugün/geçmiş" sayılmaz. Bunun için ayrı bir durum kolonu
// tutulmaz: bakiye zaten canlı hesaplanıyor (customer_ledger_entries SUM), her
// cari yazma yoluna (sipariş, tahsilat, düzeltme, silme) bir "sözü kapat"
// kancası eklemek yerine durum her okumada bakiyeden türetilir.

export const PROMISE_NOTE_MAX = 200;
// Sözün en fazla ne kadar ileri tarihli olabileceği (yazım hatasıyla 2062
// girilmesin). Geçmiş tarih serbest: gecikmiş bir sözün notu düzenlenebilmeli.
export const PROMISE_MAX_DAYS_AHEAD = 366;

const EPS = 0.005;

export interface PaymentPromise {
  date: string; // YYYY-MM-DD (İstanbul takvim günü)
  amount: number | null; // KDV dahil TL; null = tüm bakiye bekleniyor
  note: string | null;
}

export type PromiseStatus = "none" | "fulfilled" | "upcoming" | "today" | "overdue";

export class PromiseInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromiseInputError";
  }
}

function isValidIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// PUT gövdesi: { date: "YYYY-MM-DD", amount?: number|string|null, note?: string|null }.
export function parsePaymentPromiseInput(body: Record<string, unknown>, today: string): PaymentPromise {
  const date = String(body.date ?? "").trim();
  if (!date) throw new PromiseInputError("Ödeme günü zorunludur.");
  if (!isValidIsoDate(date)) throw new PromiseInputError("Geçerli bir tarih girin.");
  if (date > addDays(today, PROMISE_MAX_DAYS_AHEAD)) throw new PromiseInputError("Ödeme günü en fazla bir yıl sonrası olabilir.");

  let amount: number | null = null;
  const rawAmount = body.amount;
  if (rawAmount !== undefined && rawAmount !== null && rawAmount !== "") {
    const n = typeof rawAmount === "number" ? rawAmount : Number(String(rawAmount).replace(",", "."));
    if (!Number.isFinite(n) || n <= 0 || n > 9_999_999_999) throw new PromiseInputError("Tutar sıfırdan büyük geçerli bir sayı olmalıdır.");
    amount = Math.round(n * 100) / 100;
  }

  const note = String(body.note ?? "").trim().slice(0, PROMISE_NOTE_MAX) || null;
  return { date, amount, note };
}

// Ekran ve hatırlatma için sözün durumu. balance: + müşteri borçlu.
export function promiseStatus(promiseDate: string | null, balance: number, today: string): PromiseStatus {
  if (!promiseDate) return "none";
  if (balance <= EPS) return "fulfilled";
  if (promiseDate === today) return "today";
  return promiseDate < today ? "overdue" : "upcoming";
}

// Beklenen tutar: söz tutarı girilmişse bakiyeyi aşamaz (kısmi ödemeden
// sonra kalan kadar beklenir), girilmemişse tüm borç. Ödenmişse 0.
export function expectedPromiseAmount(promiseAmount: number | null, balance: number): number {
  if (balance <= EPS) return 0;
  const v = promiseAmount == null ? balance : Math.min(promiseAmount, balance);
  return Math.round(v * 100) / 100;
}

// Müşteriye WhatsApp ile gönderilecek nazik hatırlatma (personel wa.me
// üzerinden kendisi gönderir — otomatik mesaj YOK).
export function buildPromiseWhatsAppText(p: {
  customerName: string;
  companyName: string | null;
  amount: number;
  date: string;
  today: string;
}): string {
  const company = p.companyName?.trim() || null;
  const when = p.date === p.today ? "Bugün" : `${formatDayTR(p.date)} tarihi`;
  return [
    `Merhaba ${p.customerName},`,
    "",
    `${when} için konuştuğumuz ${formatCurrency(p.amount)} tutarındaki ödemeyi nazikçe hatırlatmak isteriz.`,
    "Ödemeyi yaptıysanız bu mesajı dikkate almayınız.",
    "",
    company ? `Teşekkürler, iyi günler dileriz.\n${company}` : "Teşekkürler, iyi günler dileriz.",
  ].join("\n");
}

// "2026-12-10" → "10.12.2026"
export function formatDayTR(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

// --- Günlük push özeti ------------------------------------------------------

export interface DuePromise { customerName: string; expected: number }
export interface DueSupplier { supplierName: string; dueToday: number }
export interface PushText { title: string; body: string; url: string }

const LIST_MAX = 3;

function listNames<T>(items: T[], fmt: (t: T) => string): string {
  const shown = items.slice(0, LIST_MAX).map(fmt).join(", ");
  return items.length > LIST_MAX ? `${shown} ve ${items.length - LIST_MAX} diğer` : shown;
}

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

// Bir firmanın o günkü müşteri ödeme sözleri → tek bildirim.
export function buildPromisePush(items: DuePromise[]): PushText | null {
  if (items.length === 0) return null;
  const url = "/admin/customers?soz=bugun";
  if (items.length === 1) {
    const [p] = items;
    return { title: `Bugün ödeme günü: ${p.customerName}`, body: `${formatCurrency(p.expected)} bekleniyor.`, url };
  }
  return {
    title: `Bugün ${items.length} müşterinin ödeme günü`,
    body: `Toplam ${formatCurrency(sum(items.map((i) => i.expected)))} bekleniyor: ${listNames(items, (i) => `${i.customerName} ${formatCurrency(i.expected)}`)}.`,
    url,
  };
}

// Bir firmanın bugün vadesi gelen (ödenmemiş) alış faturaları → tek bildirim.
// overdue: aynı tedarikçilerin daha önce vadesi geçmiş kalanı (bilgi amaçlı).
export function buildSupplierDuePush(items: DueSupplier[], overdue: number): PushText | null {
  if (items.length === 0) return null;
  const total = sum(items.map((i) => i.dueToday));
  const extra = overdue > EPS ? ` Ayrıca vadesi geçmiş ${formatCurrency(overdue)} var.` : "";
  return {
    title: items.length === 1
      ? `Bugün vadesi gelen ödeme: ${items[0].supplierName}`
      : `Bugün ${items.length} tedarikçiye ödeme vadesi`,
    body: items.length === 1
      ? `${formatCurrency(total)} ödenecek.${extra}`
      : `Toplam ${formatCurrency(total)}: ${listNames(items, (i) => `${i.supplierName} ${formatCurrency(i.dueToday)}`)}.${extra}`,
    url: "/admin/suppliers",
  };
}
