import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { MONTH_RE, asObject, monthLabel, parseAmount, payrollDates, workedInMonth } from "@/lib/employees";
import { employeesGuard } from "@/lib/employeesServer";

interface PayrollEmployee {
  id: number; name: string; monthly_salary: number; salary_due_day: number;
  start_date: string | null; end_date: string | null; added_amount: number | null;
}

async function loadEligible(tenantId: number, month: string): Promise<PayrollEmployee[]> {
  const { rows } = await pool.query<PayrollEmployee>(
    `SELECT m.id, m.name, m.monthly_salary::float AS monthly_salary, m.salary_due_day,
            m.start_date::text AS start_date, m.end_date::text AS end_date,
            (SELECT e.amount::float FROM employee_entries e WHERE e.employee_id = m.id AND e.tenant_id = m.tenant_id AND e.period = $2) AS added_amount
     FROM employees m
     WHERE m.tenant_id = $1 AND m.archived_at IS NULL AND m.monthly_salary IS NOT NULL
     ORDER BY m.name`,
    [tenantId, month]
  );
  return rows.filter((e) => workedInMonth(e, month));
}

// "Bu Ayın Maaşlarını Ekle" önizlemesi (bkz. tasarım §4): sabit maaşı olan,
// arşivli olmayan ve o ayda çalışmış herkes; o ay eklenmiş olanlar işaretli.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const month = request.nextUrl.searchParams.get("month") ?? "";
  if (!MONTH_RE.test(month)) return NextResponse.json({ error: "Geçersiz ay." }, { status: 400 });

  try {
    const employees = await loadEligible(user!.tenantId!, month);
    return NextResponse.json({
      month, label: monthLabel(month),
      items: employees.map((e) => ({
        id: e.id, name: e.name, amount: e.monthly_salary, added_amount: e.added_amount,
        ...(({ entryDate, dueDate }) => ({ entry_date: entryDate, due_date: dueDate }))(payrollDates(month, e.salary_due_day)),
      })),
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// { month, items: [{ employeeId, amount }] } — tutarlar önizlemede
// düzenlenebilir (kıst ay, kesinti). O ay zaten eklenmiş çalışan atlanır
// (period benzersizliği); uygun olmayan çalışan isteği reddettirir.
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;

  try {
    const { month, items } = asObject(await request.json());
    if (typeof month !== "string" || !MONTH_RE.test(month)) return NextResponse.json({ error: "Geçersiz ay." }, { status: 400 });
    if (!Array.isArray(items) || items.length === 0) return NextResponse.json({ error: "Eklenecek maaş seçilmedi." }, { status: 400 });

    const eligible = new Map((await loadEligible(tenantId, month)).map((e) => [e.id, e]));
    const rows: { employee: PayrollEmployee; amount: number }[] = [];
    for (const item of items as ({ employeeId?: unknown; amount?: unknown } | null)[]) {
      const employee = eligible.get(Number(item?.employeeId));
      if (!employee) return NextResponse.json({ error: "Listede olmayan bir çalışan seçildi; sayfayı yenileyin." }, { status: 400 });
      const amount = parseAmount(item?.amount);
      if (amount === null) {
        return NextResponse.json({ error: `${employee.name}: tutar sıfırdan büyük olmalı.` }, { status: 400 });
      }
      if (employee.added_amount == null) rows.push({ employee, amount });
    }

    const label = monthLabel(month);
    const client = await pool.connect();
    let added = 0;
    try {
      await client.query("BEGIN");
      for (const { employee, amount } of rows) {
        const { entryDate, dueDate } = payrollDates(month, employee.salary_due_day);
        const result = await client.query(
          `INSERT INTO employee_entries (tenant_id, employee_id, kind, direction, amount, entry_date, due_date, description, period, created_by)
           VALUES ($1, $2, 'MAAS', 1, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (employee_id, period) WHERE period IS NOT NULL DO NOTHING`,
          [tenantId, employee.id, amount, entryDate, dueDate, `${label} maaşı`, month, user!.userId]
        );
        added += result.rowCount ?? 0;
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    if (added > 0) {
      await logAudit({ tenantId, userId: user!.userId, username: user!.username, action: "employee.payroll", tableName: "employee_entries", recordId: null, detail: `${label}: ${added} çalışan` });
    }
    return NextResponse.json({ added, skipped: items.length - added });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
