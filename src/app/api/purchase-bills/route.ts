import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit } from "@/lib/auditLog";
import { parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";
import { InvalidKasaError } from "@/lib/kasalar";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import { PurchaseInputError, validDate, validateBillInput } from "@/lib/purchases";
import { BillConflictError, accountingGuard, createPurchaseBill, supplierPaymentOptionsFor } from "@/lib/purchasesServer";

const PAGE_SIZE = 50;

// Alış faturaları listesi: tedarikçi, tarih aralığı ve fatura no/tedarikçi
// adıyla arama. Ödeme durumu tedarikçi kartında (cari FIFO) görünür.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "purchases.view");
  if (denied) return denied;
  const sp = request.nextUrl.searchParams;
  const params: unknown[] = [user!.tenantId];
  let where = "pb.tenant_id = $1";
  const supplierId = sp.get("supplier_id") ? parseDbId(sp.get("supplier_id")) : null;
  if (supplierId) { params.push(supplierId); where += ` AND pb.supplier_id = $${params.length}`; }
  const from = sp.get("from");
  if (from && validDate(from)) { params.push(from); where += ` AND pb.issue_date >= $${params.length}`; }
  const to = sp.get("to");
  if (to && validDate(to)) { params.push(to); where += ` AND pb.issue_date <= $${params.length}`; }
  const q = (sp.get("q") ?? "").trim().slice(0, 100);
  if (q) {
    params.push(`%${q.toLocaleLowerCase("tr-TR").replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where += ` AND (LOWER(COALESCE(pb.invoice_no, '')) LIKE $${params.length} OR LOWER(s.name) LIKE $${params.length})`;
  }
  const offset = Math.max(0, Math.min(100000, parseInt(sp.get("offset") ?? "") || 0));

  try {
    const { rows } = await pool.query(
      `SELECT pb.id, pb.supplier_id, s.name AS supplier_name, pb.mode, pb.invoice_no, pb.issue_date::text AS issue_date,
              pb.due_date::text AS due_date, pb.description, pb.net_total::float AS net_total, pb.vat_total::float AS vat_total,
              pb.gross_total::float AS gross_total,
              (SELECT COALESCE(SUM(quantity), 0)::float FROM purchase_bill_lines l WHERE l.purchase_bill_id = pb.id AND l.stock_entry_id IS NOT NULL) AS stock_qty,
              COUNT(*) OVER()::int AS total_count
       FROM purchase_bills pb JOIN suppliers s ON s.id = pb.supplier_id AND s.tenant_id = pb.tenant_id
       WHERE ${where}
       ORDER BY pb.issue_date DESC, pb.id DESC
       LIMIT ${PAGE_SIZE} OFFSET ${offset}`,
      params
    );
    const total = rows[0]?.total_count ?? 0;
    return NextResponse.json({ items: rows.map(({ total_count: _t, ...r }) => r), total, page_size: PAGE_SIZE });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "purchases.create");
  if (denied) return denied;
  const tenantId = user!.tenantId!;

  const body = await readJson(request);
  if (!body) return invalidBody();
  let input;
  try {
    input = validateBillInput(body, await supplierPaymentOptionsFor(tenantId), todayIstanbul());
  } catch (error) {
    if (error instanceof PurchaseInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
  // "Şimdi ödendi" bir cari işlemidir.
  if (input.paidNow && !hasPermission(user!, "suppliers.manage_balance")) {
    return NextResponse.json({ error: "Ödeme girmek için Tedarikçiler › Cari Bakiye Yönetimi izni gerekir." }, { status: 403 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bill = await createPurchaseBill(client, tenantId, user!.userId, input);
    await client.query("COMMIT");
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: "purchase_bill.create", tableName: "purchase_bills",
      recordId: bill.id, detail: `${bill.supplierName}${input.invoiceNo ? ` ${input.invoiceNo}` : ""}: ${formatCurrency(input.grossTotal)}`,
    });
    return NextResponse.json({ id: bill.id, supplier_id: bill.supplierId, due_date: bill.dueDate }, { status: 201 });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    if (error instanceof BillConflictError) return NextResponse.json({ error: error.message }, { status: 409 });
    if (error instanceof InvalidKasaError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  } finally {
    client.release();
  }
}
