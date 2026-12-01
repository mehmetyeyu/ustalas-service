// Çalışanlar modülünün saf iş kuralları (bkz. docs/calisanlar-tasarim.md):
// çalışan kaydı doğrulaması, defter özeti (FIFO açık kalemler, gecikmiş /
// ödenecek / avans), aylık sabit maaş tarihleri ve Masraflar'daki maaş
// kategorisi tespiti. DB'ye dokunmaz — route'lar ve testler buradan kullanır.
import { normalizeTurkishPhone } from "@/lib/phone";
import { isValidTckn } from "@/lib/taxId";
import { isValidEmail } from "@/lib/email/validate";

export type EmployeeEntryKind = "MAAS" | "PRIM" | "ODEME";
export const ENTRY_KIND_LABELS: Record<EmployeeEntryKind, string> = { MAAS: "Maaş", PRIM: "Prim", ODEME: "Ödeme" };

// URL'deki id: yalnızca pozitif ve INT sütununa sığan tam sayı — yoksa null
// (çağıran 404 verir). Sığmayan sayı Postgres'te taşma hatası (500) olurdu.
export function parseDbId(raw: unknown): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
}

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

export class EmployeeInputError extends Error {
  constructor(readonly messages: string[]) {
    super(messages.join(" "));
    this.name = "EmployeeInputError";
  }
}

// --- IBAN --------------------------------------------------------------------

// Boşluksuz, büyük harf. Ekranda 4'lü gruplar (formatIban).
export function normalizeIban(raw: unknown): string {
  return String(raw ?? "").replace(/\s+/g, "").toUpperCase();
}

// ISO 13616 mod-97 kontrolü; TR IBAN'ı 26 karakter olmak zorunda.
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith("TR") && iban.length !== 26) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of v) rem = (rem * 10 + Number(digit)) % 97;
  }
  return rem === 1;
}

export function formatIban(iban: string | null | undefined): string {
  return (iban ?? "").replace(/(.{4})/g, "$1 ").trim();
}

// --- Çalışan kaydı -----------------------------------------------------------

export interface EmployeeInput {
  name: string;
  phone: string | null;
  email: string | null;
  tckn: string | null;
  iban: string | null;
  startDate: string | null;
  endDate: string | null;
  monthlySalary: number | null;
  salaryDueDay: number;
  userId: number | null;
  note: string | null;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function optText(v: unknown): string | null {
  const s = String(v ?? "").trim();
  return s ? s : null;
}

function validDate(v: string): boolean {
  if (!ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// POST/PUT /api/employees'in tek doğrulama noktası. Hataları tek tek toplar —
// form üstündeki kutuda madde madde gösterilir (Paraşüt'teki gibi).
export function validateEmployeeInput(raw: unknown): EmployeeInput {
  const body = asObject(raw);
  const errors: string[] = [];
  const name = String(body.name ?? "").trim();
  if (!name) errors.push("Çalışanın adı soyadı girilmeli.");
  else if (name.length > 150) errors.push("Ad soyad en fazla 150 karakter olabilir.");

  const phoneRaw = optText(body.phone);
  let phone: string | null = null;
  if (phoneRaw) {
    phone = normalizeTurkishPhone(phoneRaw);
    if (!phone) errors.push("Telefon numarası geçersiz.");
  }

  const email = optText(body.email);
  if (email && !isValidEmail(email)) errors.push("E-posta adresi geçersiz.");

  const tcknRaw = optText(body.tckn);
  const tckn = tcknRaw ? tcknRaw.replace(/\s+/g, "") : null;
  if (tckn && !isValidTckn(tckn)) errors.push("TC kimlik no geçersiz.");

  const ibanRaw = optText(body.iban);
  const iban = ibanRaw ? normalizeIban(ibanRaw) : null;
  if (iban && !isValidIban(iban)) errors.push("IBAN geçersiz.");

  const startDate = optText(body.start_date);
  if (startDate && !validDate(startDate)) errors.push("İşe giriş tarihi geçersiz.");
  const endDate = optText(body.end_date);
  if (endDate && !validDate(endDate)) errors.push("İşten çıkış tarihi geçersiz.");
  if (startDate && endDate && validDate(startDate) && validDate(endDate) && endDate < startDate) {
    errors.push("İşten çıkış tarihi işe girişten önce olamaz.");
  }

  let monthlySalary: number | null = null;
  if (body.monthly_salary != null && String(body.monthly_salary).trim() !== "") {
    monthlySalary = parseAmount(body.monthly_salary);
    if (monthlySalary === null) errors.push("Aylık sabit maaş geçersiz.");
  }

  const salaryDueDay = body.salary_due_day == null || String(body.salary_due_day).trim() === "" ? 5 : Number(body.salary_due_day);
  if (!Number.isInteger(salaryDueDay) || salaryDueDay < 1 || salaryDueDay > 31) errors.push("Maaş ödeme günü 1 ile 31 arasında olmalı.");

  const userId = body.user_id == null || body.user_id === "" ? null : Number(body.user_id);
  if (userId !== null && !Number.isInteger(userId)) errors.push("Panel kullanıcısı geçersiz.");

  const note = optText(body.note);
  if (note && note.length > 2000) errors.push("Not en fazla 2000 karakter olabilir.");
  if (errors.length) throw new EmployeeInputError(errors);
  return { name, phone, email, tckn, iban, startDate, endDate, monthlySalary, salaryDueDay, userId, note };
}

// --- Defter özeti ------------------------------------------------------------

export interface LedgerRow {
  id: number;
  kind: EmployeeEntryKind;
  amount: number;
  entry_date: string; // YYYY-MM-DD
  due_date: string | null;
  description: string | null;
}

export interface OpenItem extends LedgerRow {
  remaining: number;
  overdue: boolean;
}

export interface LedgerSummary {
  balance: number; // + ödenecek (biz borçluyuz), - avans
  overdue: number; // vadesi geçmiş kalan
  payable: number; // vadesi gelmemiş / bugün kalan
  advance: number; // fazla ödenen (avans)
  openItems: OpenItem[];
}

const EPS = 0.005;
const round2 = (n: number) => Math.round(n * 100) / 100;

// rows kronolojik (entry_date, id). Ödemeler en eski maaş/primden başlayarak
// düşülür — müşteri cari defterindeki FIFO kuralıyla aynı (bkz.
// statementOpenItems): ödeme borçtan önce gelirse avans olarak bekler ve
// sonraki maaş/prime düşer. Vadesi bugünden önce olan kalan "gecikmiş".
export function summarizeLedger(rows: LedgerRow[], today: string): LedgerSummary {
  const queue: OpenItem[] = [];
  let pool = 0;
  let balance = 0;
  for (const row of rows) {
    if (row.kind !== "ODEME") {
      balance += row.amount;
      const applied = Math.min(pool, row.amount);
      pool -= applied;
      const remaining = row.amount - applied;
      if (remaining > EPS) queue.push({ ...row, remaining, overdue: false });
      continue;
    }
    balance -= row.amount;
    let credit = row.amount;
    while (credit > EPS && queue.length > 0) {
      const applied = Math.min(queue[0].remaining, credit);
      queue[0].remaining -= applied;
      credit -= applied;
      if (queue[0].remaining <= EPS) queue.shift();
    }
    if (credit > EPS) pool += credit;
  }
  let overdue = 0;
  let payable = 0;
  const openItems = queue.map((q) => {
    const remaining = round2(q.remaining);
    const isOverdue = !!q.due_date && q.due_date < today;
    if (isOverdue) overdue += remaining; else payable += remaining;
    return { ...q, remaining, overdue: isOverdue };
  });
  return { balance: round2(balance), overdue: round2(overdue), payable: round2(payable), advance: round2(pool), openItems };
}

// Liste satırı ve arşiv uyarısındaki durum.
export type BalanceStatus = "overdue" | "payable" | "advance" | "none";
export function balanceStatus(s: Pick<LedgerSummary, "balance" | "overdue">): BalanceStatus {
  if (s.balance > EPS) return s.overdue > EPS ? "overdue" : "payable";
  if (s.balance < -EPS) return "advance";
  return "none";
}

// --- Aylık sabit maaş --------------------------------------------------------

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

// "2026-11" → hakediş ayın son günü (2026-11-30), vade bir sonraki ayın
// ödeme günü (2026-12-05); o ayda o gün yoksa ayın son günü.
export function payrollDates(month: string, dueDay: number): { monthStart: string; entryDate: string; dueDate: string } {
  const [y, m] = month.split("-").map(Number);
  const entryDate = `${y}-${pad(m)}-${pad(lastDayOfMonth(y, m))}`;
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const day = Math.min(dueDay, lastDayOfMonth(ny, nm));
  return { monthStart: `${y}-${pad(m)}-01`, entryDate, dueDate: `${ny}-${pad(nm)}-${pad(day)}` };
}

const TR_MONTHS = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${TR_MONTHS[m - 1]} ${y}`;
}

// O ayda çalışmış mı: işe giriş ay sonundan sonra değil, çıkış ay başından önce değil.
export function workedInMonth(e: { start_date: string | null; end_date: string | null }, month: string): boolean {
  const { monthStart, entryDate } = payrollDates(month, 1);
  if (e.start_date && e.start_date > entryDate) return false;
  if (e.end_date && e.end_date < monthStart) return false;
  return true;
}

// --- Masraflar'daki maaş kategorileri ---------------------------------------

// Bugün maaşı Masraflar'a yazan firmalar var ("Ali Maaş", "Personal Maaşı",
// "Personel Maaşı"). Çalışanlar kullanılırken Masraflar'a da yazılırsa raporda
// iki kez gider sayılır — bu kategoriler uyarı için tespit edilir.
export function isSalaryExpenseCategory(category: string): boolean {
  const c = category.toLocaleLowerCase("tr-TR");
  return /maa[şs]|personel|personal/.test(c);
}

// --- Maaş / prim / ödeme kaydı -----------------------------------------------

export interface EntryInput {
  kind: EmployeeEntryKind;
  amount: number;
  entryDate: string;
  dueDate: string | null;
  description: string | null;
  paymentType: string | null;
  kasaId: unknown;
}

// Çalışana ödemede geçerli ödeme şekilleri: Genel Ayarlar'daki liste, Cari ve
// Mail Order hariç (personele cari ya da tedarikçi kartıyla ödeme olmaz).
export function employeePaymentOptions(flatOptions: string[]): string[] {
  return flatOptions.filter((t) => t !== "Cari" && t !== "Mail Order" && !t.endsWith(" Mail Order"));
}

export function validateEntryInput(raw: unknown, paymentOptions: string[], today: string): EntryInput {
  const body = asObject(raw);
  const errors: string[] = [];
  const kind = String(body.kind ?? "") as EmployeeEntryKind;
  if (kind !== "MAAS" && kind !== "PRIM" && kind !== "ODEME") errors.push("Kayıt türü geçersiz.");
  const amount = parseAmount(body.amount);
  if (amount === null) errors.push("Tutar sıfırdan büyük olmalı.");
  const entryDate = optText(body.entry_date) ?? today;
  if (!validDate(entryDate)) errors.push("Tarih geçersiz.");
  const description = optText(body.description);
  if (description && description.length > 500) errors.push("Açıklama en fazla 500 karakter olabilir.");

  let dueDate: string | null = null;
  let paymentType: string | null = null;
  let kasaId: unknown = null;
  if (kind === "ODEME") {
    paymentType = optText(body.payment_type);
    if (!paymentType || !paymentOptions.includes(paymentType)) errors.push("Ödeme şekli seçilmeli.");
    kasaId = body.kasa_id ?? null;
  } else if (kind === "MAAS" || kind === "PRIM") {
    dueDate = optText(body.due_date) ?? entryDate;
    if (!validDate(dueDate)) errors.push("Ödeneceği tarih geçersiz.");
  }
  if (errors.length) throw new EmployeeInputError(errors);
  return { kind, amount: amount!, entryDate, dueDate, description, paymentType, kasaId };
}
