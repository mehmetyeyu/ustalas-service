import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import { BillConflictError, accountingGuard, deletePurchaseBill, loadSupplierOpenItems } from "@/lib/purchasesServer";

// Fatura detayı: satırlar (ürün kodu, stok/masraf) ve ödeme durumu — kalan
// tutar tedarikçi carisinin FIFO açık kalemlerinden gelir.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "purchases.view");
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const { rows } = await pool.query(
      `SELECT pb.id, pb.supplier_id, s.name AS supplier_name, pb.mode, pb.invoice_no, pb.issue_date::text AS issue_date,
              pb.due_date::text AS due_date, pb.description, pb.net_total::float AS net_total, pb.vat_total::float AS vat_total,
              pb.gross_total::float AS gross_total, pb.expense_category, pb.created_at, u.username AS created_by_name
       FROM purchase_bills pb
       JOIN suppliers s ON s.id = pb.supplier_id AND s.tenant_id = pb.tenant_id
       LEFT JOIN users u ON u.id = pb.created_by
       WHERE pb.id = $1 AND pb.tenant_id = $2`,
      [id, tenantId]
    );
    const bill = rows[0];
    if (!bill) return NextResponse.json({ error: "Fatura bulunamadı." }, { status: 404 });
    const lines = (await pool.query(
      `SELECT l.position, l.description, l.product_id, p.code AS product_code, l.quantity::float AS quantity,
              l.unit_price::float AS unit_price, l.vat_rate, l.line_net::float AS line_net, l.line_vat::float AS line_vat,
              l.expense_category, (l.stock_entry_id IS NOT NULL) AS in_stock
       FROM purchase_bill_lines l LEFT JOIN products p ON p.id = l.product_id AND p.tenant_id = l.tenant_id
       WHERE l.purchase_bill_id = $1 AND l.tenant_id = $2 ORDER BY l.position`,
      [id, tenantId]
    )).rows;
    const open = (await loadSupplierOpenItems(tenantId, bill.supplier_id, todayIstanbul())).find((o) => o.kind === "FATURA" && o.purchase_bill_id === id);
    const remaining = open?.remaining ?? 0;
    return NextResponse.json({
      ...bill, lines,
      remaining, overdue: open?.overdue ?? false,
      payment_status: remaining <= 0.005 ? "paid" : remaining < bill.gross_total - 0.005 ? "partial" : open?.overdue ? "overdue" : "unpaid",
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "purchases.delete");
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const deleted = await deletePurchaseBill(client, tenantId, id);
    if (!deleted) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Fatura bulunamadı." }, { status: 404 });
    }
    await client.query("COMMIT");
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: "purchase_bill.delete", tableName: "purchase_bills",
      recordId: id, detail: `${deleted.supplierName}${deleted.invoiceNo ? ` ${deleted.invoiceNo}` : ""}: ${formatCurrency(deleted.grossTotal)}`,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof BillConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  } finally {
    client.release();
  }
}
