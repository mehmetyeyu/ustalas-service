import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { EmployeeInputError, balanceStatus, parseDbId, validateEmployeeInput } from "@/lib/employees";
import { EMPLOYEE_COLUMNS, employeePaymentOptionsFor, employeesGuard, loadEntries, summariesByEmployee, userBelongsToTenant } from "@/lib/employeesServer";

type Ctx = { params: Promise<{ id: string }> };

// Çalışan detayı: kayıt, defter (hareketler + kalan bakiye sütunu), FIFO
// özet (açık kalemler, gecikmiş/ödenecek/avans) ve ödeme formu seçenekleri.
// Başka firmanın kaydı ya da olmayan id → 404 (diğer uçlarla aynı).
export async function GET(_request: NextRequest, { params }: Ctx) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

  try {
    const { rows } = await pool.query(`SELECT ${EMPLOYEE_COLUMNS} FROM employees WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
    const employee = rows[0];
    if (!employee) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

    const [entries, paymentOptions, users] = await Promise.all([
      loadEntries(tenantId, [id]),
      employeePaymentOptionsFor(tenantId),
      pool.query<{ id: number; username: string }>(
        "SELECT id, username FROM users WHERE tenant_id = $1 AND is_active ORDER BY username", [tenantId]
      ),
    ]);
    const summary = summariesByEmployee(entries, [id]).get(id)!;
    let running = 0;
    const history = entries.map((e) => {
      running += e.kind === "ODEME" ? -e.amount : e.amount;
      return { ...e, balance_after: Math.round(running * 100) / 100 };
    });
    return NextResponse.json({
      employee,
      summary: { ...summary, status: balanceStatus(summary) },
      entries: history.reverse(), // en yeni üstte
      payment_options: paymentOptions,
      users: users.rows,
          });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: Ctx) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

  try {
    const input = validateEmployeeInput(await request.json());
    if (!(await userBelongsToTenant(input.userId, tenantId))) {
      return NextResponse.json({ error: "Panel kullanıcısı bulunamadı." }, { status: 400 });
    }
    const result = await pool.query(
      `UPDATE employees SET name = $3, phone = $4, email = $5, tckn = $6, iban = $7, start_date = $8, end_date = $9,
              monthly_salary = $10, salary_due_day = $11, user_id = $12, note = $13, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2`,
      [id, tenantId, input.name, input.phone, input.email, input.tckn, input.iban, input.startDate, input.endDate,
        input.monthlySalary, input.salaryDueDay, input.userId, input.note]
    );
    if (result.rowCount === 0) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });
    await logAudit({ tenantId, userId: user!.userId, username: user!.username, action: "employee.update", tableName: "employees", recordId: id, detail: input.name });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof EmployeeInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// Yalnızca hiç kaydı olmayan çalışan silinir (yanlış açılmış kayıt); kaydı
// olan arşivlenir — maaş/ödeme geçmişi ve Kasa hareketleri kaybolmasın.
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

  try {
    const result = await pool.query<{ name: string }>(
      `DELETE FROM employees WHERE id = $1 AND tenant_id = $2
         AND NOT EXISTS (SELECT 1 FROM employee_entries e WHERE e.employee_id = $1 AND e.tenant_id = $2)
       RETURNING name`,
      [id, tenantId]
    );
    if (result.rowCount === 0) {
      const exists = await pool.query("SELECT 1 FROM employees WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
      if (exists.rowCount === 0) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });
      return NextResponse.json({ error: "Bu çalışanın maaş/ödeme kayıtları var; silmek yerine arşivleyin." }, { status: 409 });
    }
    await logAudit({ tenantId, userId: user!.userId, username: user!.username, action: "employee.delete", tableName: "employees", recordId: id, detail: result.rows[0].name });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
