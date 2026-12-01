import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { invalidBody, readJson } from "@/lib/apiBody";
import { logAudit } from "@/lib/auditLog";
import { todayIstanbul } from "@/lib/quotes";
import { balanceStatus } from "@/lib/ledgerFifo";
import { PurchaseInputError, validateSupplierInput } from "@/lib/purchases";
import { accountingGuard, loadSupplierSummaries } from "@/lib/purchasesServer";

// Varsayılan: sipariş ve ürün formlarındaki Tedarikçi alanı için dizin listesi
// (oturum açmış herkese; bkz. src/lib/directories.ts). İstemci tarafında
// TanStack Query önbelleğinde tutulur (src/lib/queries.ts).
//
// ?view=balances: Tedarikçiler sayfası (ön muhasebe) — kart bilgileri ve cari
// özeti (bakiye, gecikmiş, avans). suppliers.view ister.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });

  try {
    if (request.nextUrl.searchParams.get("view") !== "balances") {
      const result = await pool.query("SELECT id, name FROM suppliers WHERE tenant_id = $1 ORDER BY name", [user.tenantId]);
      return NextResponse.json(result.rows);
    }
    const denied = accountingGuard(user, "suppliers.view");
    if (denied) return denied;
    const tenantId = user.tenantId!;
    const { rows: suppliers } = await pool.query<{ id: number; name: string; phone: string | null; tax_no: string | null; open_bills: number }>(
      `SELECT s.id, s.name, s.phone, s.tax_no,
              (SELECT COUNT(*)::int FROM purchase_bills pb WHERE pb.supplier_id = s.id AND pb.tenant_id = s.tenant_id) AS bill_count
       FROM suppliers s WHERE s.tenant_id = $1 ORDER BY s.name`,
      [tenantId]
    );
    // Yalnızca carisi başlamış tedarikçilerin defteri yüklenir (Mail Order
    // tahsilatı da cari başlangıcından sayılır, bkz. loadSupplierLedger).
    const active = (await pool.query<{ supplier_id: number }>(
      "SELECT DISTINCT supplier_id FROM supplier_ledger_entries WHERE tenant_id = $1", [tenantId]
    )).rows.map((r) => r.supplier_id);
    const today = todayIstanbul();
    const soon = new Date(`${today}T00:00:00Z`);
    soon.setUTCDate(soon.getUTCDate() + 7);
    const summaries = await loadSupplierSummaries(tenantId, active, today, soon.toISOString().slice(0, 10));
    const items = suppliers.map((s) => {
      const sum = summaries.get(s.id);
      return {
        ...s,
        balance: sum?.balance ?? 0, overdue: sum?.overdue ?? 0, advance: sum?.advance ?? 0,
        open_items: sum?.open_items ?? 0, next_due: sum?.next_due ?? null,
        status: sum ? balanceStatus(sum) : "none",
        has_ledger: !!sum,
      };
    });
    const dueThisWeek = [...summaries.values()].reduce((t, x) => t + x.due_soon, 0);
    const round2 = (n: number) => Math.round(n * 100) / 100;
    return NextResponse.json({
      items,
      totals: {
        payable: round2(items.reduce((t, i) => t + Math.max(i.balance, 0), 0)),
        overdue: round2(items.reduce((t, i) => t + i.overdue, 0)),
        advance: round2(items.reduce((t, i) => t + i.advance, 0)),
        due_this_week: round2(dueThisWeek),
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "suppliers.create")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const body = await readJson(request);
    if (!body) return invalidBody();
    const s = validateSupplierInput(body);
    const result = await pool.query<{ id: number; name: string }>(
      `INSERT INTO suppliers (tenant_id, name, tax_no, tax_office, phone, email, address, iban, contact_name, payment_term_days, note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (tenant_id, name) DO NOTHING
       RETURNING id, name`,
      [user.tenantId, s.name, s.taxNo, s.taxOffice, s.phone, s.email, s.address, s.iban, s.contactName, s.paymentTermDays, s.note]
    );
    if (!result.rows[0]) return NextResponse.json({ error: `"${s.name}" adında bir tedarikçi zaten var (siparişlerden otomatik eklenmiş olabilir). Listeden açıp Düzenle ile bilgilerini girin.` }, { status: 409 });
    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "supplier.create", tableName: "suppliers", recordId: result.rows[0].id, detail: s.name,
    });
    return NextResponse.json(result.rows[0], { status: 201 });
  } catch (error) {
    if (error instanceof PurchaseInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
