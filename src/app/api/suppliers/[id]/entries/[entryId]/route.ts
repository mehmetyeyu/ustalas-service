import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { formatCurrency } from "@/lib/format";
import { SUPPLIER_ENTRY_LABELS } from "@/lib/purchases";
import { accountingGuard } from "@/lib/purchasesServer";

// Elle girilen ödeme ya da açılış kaydını siler (düzenleme yok; hatalı kayıt
// silinip yeniden girilir). Fatura satırı ve faturayla birlikte girilen ödeme
// buradan silinmez — fatura silinince onlar da gider.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string; entryId: string }> }) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "suppliers.manage_balance");
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const { id, entryId } = await params;
  const supplierId = parseDbId(id);
  const entry = parseDbId(entryId);
  if (!supplierId || !entry) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const { rows } = await pool.query<{ kind: string; amount: number; name: string; purchase_bill_id: number | null }>(
      `SELECT e.kind, e.amount::float AS amount, s.name, e.purchase_bill_id FROM supplier_ledger_entries e
       JOIN suppliers s ON s.id = e.supplier_id AND s.tenant_id = e.tenant_id
       WHERE e.id = $1 AND e.supplier_id = $2 AND e.tenant_id = $3`,
      [entry, supplierId, tenantId]
    );
    const r = rows[0];
    if (!r) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    if (r.kind === "FATURA" || r.purchase_bill_id !== null) {
      return NextResponse.json({ error: "Bu kayıt bir alış faturasına bağlı; faturayı silin." }, { status: 409 });
    }
    await pool.query("DELETE FROM supplier_ledger_entries WHERE id = $1 AND tenant_id = $2", [entry, tenantId]);
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: "supplier.entry_delete",
      tableName: "supplier_ledger_entries", recordId: entry, detail: `${r.name}: ${SUPPLIER_ENTRY_LABELS[r.kind]} ${formatCurrency(r.amount)}`,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
