import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { EmployeeInputError, balanceStatus, isSalaryExpenseCategory, validateEmployeeInput } from "@/lib/employees";
import { EMPLOYEE_COLUMNS, employeesGuard, loadEntries, salaryExpenseCategories, salaryRecurringTemplates, summariesByEmployee, userBelongsToTenant } from "@/lib/employeesServer";

// Çalışanlar listesi (bkz. docs/calisanlar-tasarim.md §5.1). Firma başına
// 10–30 çalışan beklenir — sayfalama yok; arama/filtre/sıralama sunucuda.
// ?q= ad/telefon/e-posta · ?status=payable|overdue|advance|none · ?archived=1
// · ?sort=balance|name. Altta toplamlar ve Masraflar'daki maaş kategorileri
// (çift sayım uyarısı) döner.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;

  try {
    const sp = request.nextUrl.searchParams;
    const q = (sp.get("q") ?? "").trim();
    const archived = sp.get("archived") === "1";
    // Geçersiz değer yok sayılır (filtresiz liste), boş liste dönmez.
    const statusRaw = sp.get("status");
    const status = (["payable_any", "overdue", "payable", "advance", "none"] as const).find((v) => v === statusRaw) ?? null;
    const sort = sp.get("sort") === "name" ? "name" : "balance";

    const params: unknown[] = [tenantId];
    let where = `tenant_id = $1 AND archived_at IS ${archived ? "NOT NULL" : "NULL"}`;
    if (q) {
      // % ve _ joker değil, harf olarak aransın.
      const escaped = q.slice(0, 100).toLocaleLowerCase("tr-TR").replace(/[\\%_]/g, (c) => `\\${c}`);
      params.push(`%${escaped}%`);
      where += ` AND (LOWER(name) LIKE $2 OR LOWER(COALESCE(email, '')) LIKE $2 OR REPLACE(COALESCE(phone, ''), ' ', '') LIKE REPLACE($2, ' ', ''))`;
    }
    const [{ rows: employees }, categories, recurringTemplates, users] = await Promise.all([
      pool.query(`SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE ${where}`, params),
      salaryExpenseCategories(tenantId, isSalaryExpenseCategory),
      salaryRecurringTemplates(tenantId, isSalaryExpenseCategory),
      // Yeni çalışan formundaki "Panel kullanıcısı" seçimi için.
      pool.query<{ id: number; username: string }>("SELECT id, username FROM users WHERE tenant_id = $1 AND is_active ORDER BY username", [tenantId]),
    ]);
    const ids = employees.map((e) => e.id as number);
    const summaries = summariesByEmployee(await loadEntries(tenantId, ids), ids);

    let items = employees.map((e) => {
      const s = summaries.get(e.id)!;
      return {
        id: e.id, name: e.name, phone: e.phone, email: e.email, monthly_salary: e.monthly_salary, archived_at: e.archived_at,
        balance: s.balance, overdue: s.overdue, advance: s.advance, status: balanceStatus(s),
      };
    });
    if (status === "payable_any") items = items.filter((i) => i.status === "payable" || i.status === "overdue");
    else if (status) items = items.filter((i) => i.status === status);
    items.sort((a, b) => sort === "name"
      ? a.name.localeCompare(b.name, "tr")
      : b.balance - a.balance || a.name.localeCompare(b.name, "tr"));

    const totals = items.reduce(
      (t, i) => ({ payable: t.payable + Math.max(i.balance, 0), advance: t.advance + i.advance }),
      { payable: 0, advance: 0 }
    );
    return NextResponse.json({
      items,
      totals: { count: items.length, payable: Math.round(totals.payable * 100) / 100, advance: Math.round(totals.advance * 100) / 100 },
      salary_expense_categories: categories,
      salary_recurring_templates: recurringTemplates,
      users: users.rows,
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;

  try {
    const input = validateEmployeeInput(await request.json());
    if (!(await userBelongsToTenant(input.userId, tenantId))) {
      return NextResponse.json({ error: "Panel kullanıcısı bulunamadı." }, { status: 400 });
    }
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO employees (tenant_id, name, phone, email, tckn, iban, start_date, end_date, monthly_salary, salary_due_day, user_id, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [tenantId, input.name, input.phone, input.email, input.tckn, input.iban, input.startDate, input.endDate,
        input.monthlySalary, input.salaryDueDay, input.userId, input.note]
    );
    await logAudit({ tenantId, userId: user!.userId, username: user!.username, action: "employee.create", tableName: "employees", recordId: rows[0].id, detail: input.name });
    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (error) {
    if (error instanceof EmployeeInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
