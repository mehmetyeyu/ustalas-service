import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { isEmployeesEnabled } from "@/lib/modules";
import { getAppSettings } from "@/lib/settings";
import { flatPaymentOptions } from "@/lib/paymentTypes";
import { todayIstanbul } from "@/lib/quotes";
import { employeePaymentOptions, summarizeLedger, type LedgerRow, type LedgerSummary } from "@/lib/employees";

type AuthUser = { role: string; permissions?: string[] | null; tenantId?: number | null; addons?: readonly string[] | null };

// /api/employees/* uçlarının ortak kapısı: firma kullanıcısı mı, modül açık mı
// (src/lib/modules.ts), Yönetici mi. Çalışanlar yalnızca Yönetici'ye açık —
// maaş bilgisi hassas, personele devredilemez (kullanıcı kararı 2026-11-30).
// Yanıt dönerse istek orada biter.
export function employeesGuard(user: AuthUser | null): NextResponse | null {
  if (!user || user.tenantId == null) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!isEmployeesEnabled(user)) return NextResponse.json({ error: "Bu modül firmanızda açık değil." }, { status: 403 });
  if (user.role !== "admin") return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  return null;
}

export async function employeePaymentOptionsFor(tenantId: number): Promise<string[]> {
  const { payment_types } = await getAppSettings(tenantId);
  return employeePaymentOptions(flatPaymentOptions(payment_types));
}

export interface EntryRow extends LedgerRow {
  employee_id: number;
  payment_type: string | null;
  kasa_id: number | null;
  kasa_name: string | null;
}

// Bir ya da birden çok çalışanın defter kayıtları, kronolojik. Firma başına
// 10–30 çalışan ve ayda birkaç kayıt beklenir — tek sorguda okunup FIFO
// özetleri JS'te hesaplanır (bkz. summarizeLedger).
export async function loadEntries(tenantId: number, employeeIds: number[]): Promise<EntryRow[]> {
  if (employeeIds.length === 0) return [];
  const { rows } = await pool.query<EntryRow>(
    `SELECT e.id, e.employee_id, e.kind, e.amount::float AS amount, e.entry_date::text AS entry_date,
            e.due_date::text AS due_date, e.description, e.payment_type, e.kasa_id, k.name AS kasa_name
     FROM employee_entries e
     LEFT JOIN kasalar k ON k.id = e.kasa_id AND k.tenant_id = e.tenant_id
     WHERE e.tenant_id = $1 AND e.employee_id = ANY($2)
     ORDER BY e.entry_date, e.id`,
    [tenantId, employeeIds]
  );
  return rows;
}

export function summariesByEmployee(rows: EntryRow[], employeeIds: number[], today = todayIstanbul()): Map<number, LedgerSummary> {
  const grouped = new Map<number, EntryRow[]>(employeeIds.map((id) => [id, []]));
  for (const r of rows) grouped.get(r.employee_id)?.push(r);
  return new Map(Array.from(grouped, ([id, list]) => [id, summarizeLedger(list, today)]));
}

// Masraflar'daki maaş kategorileri (çift sayım uyarısı, bkz. tasarım §3.1).
export async function salaryExpenseCategories(tenantId: number, isSalary: (c: string) => boolean): Promise<string[]> {
  const { rows } = await pool.query<{ category: string }>(
    "SELECT DISTINCT category FROM expenses WHERE tenant_id = $1 ORDER BY category",
    [tenantId]
  );
  return rows.map((r) => r.category).filter(isSalary);
}

// Aktif sabit gider şablonlarından maaş kategorisindekiler: "Sabit Giderleri
// Ekle" bunları her ay Masraflar'a yeniden yazar — Çalışanlar'dan da maaş
// girilirse aynı maaş raporda iki kez gider sayılır. Pasife alınması gerekir.
export async function salaryRecurringTemplates(tenantId: number, isSalary: (c: string) => boolean): Promise<string[]> {
  const { rows } = await pool.query<{ category: string }>(
    "SELECT DISTINCT category FROM recurring_expenses WHERE tenant_id = $1 AND is_active ORDER BY category",
    [tenantId]
  );
  return rows.map((r) => r.category).filter(isSalary);
}

export const EMPLOYEE_COLUMNS = `id, name, phone, email, tckn, iban, start_date::text AS start_date, end_date::text AS end_date,
  monthly_salary::float AS monthly_salary, salary_due_day, user_id, note, archived_at::text AS archived_at`;

// Çalışanlar'daki hangi kayıtlar gider sayılır — Genel Ayarlar'daki "Maaşı
// Hakediş Tarihinde Gider Say" (app_settings.salary_expense_basis, bkz.
// docs/calisanlar-tasarim.md §3.1): hakediş (varsayılan) → maaş + prim kendi
// hakediş tarihinde; ödeme → ödeme/avans ödendiği gün. İkisi birden asla
// sayılmaz. Raporlar ve Yıllık Özet AYNI ifadeyi kullanır (sapmasınlar diye).
// tenantParam: sorgudaki tenant_id yer tutucusu (ör. "$3").
export function personnelExpenseKindsSql(tenantParam: string): string {
  return `(CASE (SELECT salary_expense_basis FROM app_settings WHERE tenant_id = ${tenantParam})
    WHEN 'payment' THEN ARRAY['ODEME'] ELSE ARRAY['MAAS', 'PRIM'] END)::varchar[]`;
}

// İsteğe bağlı panel kullanıcısı bağı yalnızca aynı firmanın kullanıcısına olabilir.
export async function userBelongsToTenant(userId: number | null, tenantId: number): Promise<boolean> {
  if (userId === null) return true;
  const r = await pool.query("SELECT 1 FROM users WHERE id = $1 AND tenant_id = $2", [userId, tenantId]);
  return (r.rowCount ?? 0) > 0;
}
