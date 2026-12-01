import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";
import { logAudit } from "@/lib/auditLog";
import { todayIstanbul } from "@/lib/quotes";
import { balanceStatus } from "@/lib/ledgerFifo";
import { PurchaseInputError, validateSupplierInput } from "@/lib/purchases";
import {
  SUPPLIER_COLUMNS, accountingGuard, loadSupplierOpenItems, loadSupplierStatement, loadSupplierSummaries, supplierPaymentOptionsFor,
} from "@/lib/purchasesServer";

// Tedarikçi kartı: bilgiler, cari özeti, açık kalemler (FIFO) ve ekstre
// (yeniden eskiye, yürüyen bakiyeyle).
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "suppliers.view");
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const { rows } = await pool.query(`SELECT ${SUPPLIER_COLUMNS} FROM suppliers WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
    if (!rows[0]) return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    const today = todayIstanbul();
    const [summaries, openItems, statement] = await Promise.all([
      loadSupplierSummaries(tenantId, [id], today), loadSupplierOpenItems(tenantId, id, today), loadSupplierStatement(tenantId, id),
    ]);
    const summary = summaries.get(id) ?? { balance: 0, overdue: 0, payable: 0, advance: 0 };
    const canPay = hasPermission(user!, "suppliers.manage_balance");
    return NextResponse.json({
      supplier: rows[0],
      summary: {
        balance: summary.balance, overdue: summary.overdue, payable: summary.payable, advance: summary.advance,
        status: balanceStatus(summary),
      },
      open_items: openItems,
      statement: statement.rows,
      statement_total: statement.total,
      payment_options: canPay ? await supplierPaymentOptionsFor(tenantId) : [],
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "suppliers.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const body = await readJson(request);
    if (!body) return invalidBody();
    const s = validateSupplierInput(body);
    const result = await pool.query(
      `UPDATE suppliers SET name = $1, tax_no = $2, tax_office = $3, phone = $4, email = $5, address = $6, iban = $7,
         contact_name = $8, payment_term_days = $9, note = $10
       WHERE id = $11 AND tenant_id = $12`,
      [s.name, s.taxNo, s.taxOffice, s.phone, s.email, s.address, s.iban, s.contactName, s.paymentTermDays, s.note, id, user.tenantId]
    );
    if (result.rowCount === 0) return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "supplier.update", tableName: "suppliers", recordId: id, detail: s.name,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof PurchaseInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    if ((error as { code?: string }).code === "23505") return NextResponse.json({ error: "Bu adla başka bir tedarikçi var." }, { status: 409 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// Faturası ya da cari kaydı olan tedarikçi silinmez (geçmiş bozulmasın).
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "suppliers.delete")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const used = await pool.query(
      `SELECT 1 FROM supplier_ledger_entries WHERE supplier_id = $1 AND tenant_id = $2
       UNION ALL SELECT 1 FROM purchase_bills WHERE supplier_id = $1 AND tenant_id = $2 LIMIT 1`,
      [id, user.tenantId]
    );
    if (used.rowCount) {
      return NextResponse.json({ error: "Bu tedarikçinin faturası ya da cari kaydı var; silinemez." }, { status: 409 });
    }
    const result = await pool.query<{ name: string }>("DELETE FROM suppliers WHERE id = $1 AND tenant_id = $2 RETURNING name", [id, user.tenantId]);
    if (result.rowCount === 0) return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "supplier.delete", tableName: "suppliers", recordId: id, detail: result.rows[0].name,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
