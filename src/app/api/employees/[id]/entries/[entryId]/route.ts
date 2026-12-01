import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { formatCurrency } from "@/lib/format";
import { ENTRY_KIND_LABELS, parseDbId, type EmployeeEntryKind } from "@/lib/employees";
import { employeesGuard } from "@/lib/employeesServer";

// Kayıt düzenleme yok (cari defterdeki gibi): hatalı kayıt silinip yeniden
// girilir. Silme kayıt geçmişine düşer.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string; entryId: string }> }) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const { id, entryId } = await params;
  const employeeId = parseDbId(id);
  const entry = parseDbId(entryId);
  if (!employeeId || !entry) return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });

  try {
    const { rows, rowCount } = await pool.query<{ kind: EmployeeEntryKind; amount: number; name: string }>(
      `DELETE FROM employee_entries e USING employees m
       WHERE e.id = $1 AND e.employee_id = $2 AND e.tenant_id = $3 AND m.id = e.employee_id AND m.tenant_id = e.tenant_id
       RETURNING e.kind, e.amount::float AS amount, m.name`,
      [entry, employeeId, tenantId]
    );
    if (!rowCount) return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
    const r = rows[0];
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: "employee.entry_delete", tableName: "employee_entries",
      recordId: entry, detail: `${r.name}: ${ENTRY_KIND_LABELS[r.kind]} ${formatCurrency(r.amount)}`,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
