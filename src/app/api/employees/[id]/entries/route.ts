import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import { ENTRY_KIND_LABELS, EmployeeInputError, validateEntryInput, parseDbId } from "@/lib/employees";
import { employeePaymentOptionsFor, employeesGuard } from "@/lib/employeesServer";

// Maaş / prim / ödeme ekle (bkz. docs/calisanlar-tasarim.md §2.2). Ödemede kasa,
// Masraflar ile aynı yoldan çözülür (Nakit'te seçilen kasa, başka tipte o tipe
// bağlı kasa) ve hareket Kasa defterine "Personel ödemesi" olarak düşer.
// Arşivli çalışana da kayıt girilebilir (ayrılan ustaya kalan ödeme).
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

  try {
    const body = await request.json();
    const employee = await pool.query<{ name: string }>("SELECT name FROM employees WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
    if (employee.rowCount === 0) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

    const input = validateEntryInput(body, await employeePaymentOptionsFor(tenantId), todayIstanbul());
    const kasaId = input.kind === "ODEME" ? await resolveKasaId(pool, tenantId, input.paymentType, input.kasaId) : null;
    // Personel ödemesi TL — döviz kasasına yazılırsa TL tutar o kasanın para
    // biriminde sayılırdı (ekran döviz kasalarını zaten göstermiyor).
    if (kasaId !== null) {
      const k = await pool.query<{ currency: string }>("SELECT currency FROM kasalar WHERE id = $1 AND tenant_id = $2", [kasaId, tenantId]);
      if (k.rows[0]?.currency !== "TRY") return NextResponse.json({ error: "Personel ödemesi yalnızca TL kasaya yazılabilir." }, { status: 400 });
    }
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO employee_entries (tenant_id, employee_id, kind, direction, amount, entry_date, due_date, description, payment_type, kasa_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [tenantId, id, input.kind, input.kind === "ODEME" ? -1 : 1, input.amount, input.entryDate, input.dueDate,
        input.description, input.paymentType, kasaId, user!.userId]
    );
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: "employee.entry_add", tableName: "employee_entries",
      recordId: rows[0].id, detail: `${employee.rows[0].name}: ${ENTRY_KIND_LABELS[input.kind]} ${formatCurrency(input.amount)}`,
    });
    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (error) {
    if (error instanceof EmployeeInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    if (error instanceof InvalidKasaError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
