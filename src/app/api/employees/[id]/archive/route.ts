import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { employeesGuard } from "@/lib/employeesServer";
import { asObject, parseDbId } from "@/lib/employees";

// Arşivle / arşivden çıkar ({ archived: boolean }). Bakiyesi sıfır değilken de
// arşivlenebilir (kullanıcı kararı 2026-11-30) — uyarıyı ekran gösterir,
// kayıtlar kalır, arşivdekiler listesinden ödeme girilebilir.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = employeesGuard(user);
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });

  try {
    const { archived } = asObject(await request.json());
    if (typeof archived !== "boolean") return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    const result = await pool.query<{ name: string }>(
      `UPDATE employees SET archived_at = ${archived ? "COALESCE(archived_at, NOW())" : "NULL"}, updated_at = NOW()
       WHERE id = $1 AND tenant_id = $2 RETURNING name`,
      [id, tenantId]
    );
    if (result.rowCount === 0) return NextResponse.json({ error: "Çalışan bulunamadı." }, { status: 404 });
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username,
      action: archived ? "employee.archive" : "employee.unarchive", tableName: "employees", recordId: id, detail: result.rows[0].name,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof SyntaxError) return NextResponse.json({ error: "Geçersiz istek." }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
