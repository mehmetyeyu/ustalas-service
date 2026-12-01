import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import { PurchaseInputError, SUPPLIER_ENTRY_LABELS, validateSupplierEntryInput } from "@/lib/purchases";
import { BillConflictError, accountingGuard, assertTryKasa, beforeOpeningError, openingDate, supplierPaymentOptionsFor } from "@/lib/purchasesServer";

// Tedarikçiye ödeme (kasadan çıkış; en eski açık faturadan düşer) ya da cari
// açılışı ("borcum var" / "avans verdim"). Faturalar burada değil,
// /api/purchase-bills'ten girilir.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "suppliers.manage_balance");
  if (denied) return denied;
  const tenantId = user!.tenantId!;
  const id = parseDbId((await params).id);
  if (!id) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const body = await readJson(request);
    if (!body) return invalidBody();
    const supplier = await pool.query<{ name: string }>("SELECT name FROM suppliers WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
    if (supplier.rowCount === 0) return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    const input = validateSupplierEntryInput(body, await supplierPaymentOptionsFor(tenantId), todayIstanbul());
    if (input.kind === "ODEME") {
      const opening = await openingDate(pool, tenantId, id);
      if (opening && input.entryDate < opening) return NextResponse.json({ error: beforeOpeningError(opening) }, { status: 400 });
    } else {
      // Açılış, carideki en eski kayıttan sonra olamaz (o kayıtlar açılışa dahil sayılırdı).
      const first = await pool.query<{ d: string | null }>(
        "SELECT MIN(entry_date)::text AS d FROM supplier_ledger_entries WHERE tenant_id = $1 AND supplier_id = $2", [tenantId, id]
      );
      const d = first.rows[0]?.d;
      if (d && input.entryDate > d) {
        return NextResponse.json({ error: "Açılış bakiyesinin tarihi, carideki ilk kayıttan sonra olamaz." }, { status: 400 });
      }
    }
    const kasaId = input.kind === "ODEME" ? await resolveKasaId(pool, tenantId, input.paymentType, input.kasaId) : null;
    await assertTryKasa(pool, tenantId, kasaId);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO supplier_ledger_entries (tenant_id, supplier_id, kind, direction, amount, entry_date, due_date, description, payment_type, kasa_id, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [tenantId, id, input.kind, input.direction, input.amount, input.entryDate, input.dueDate, input.description,
        input.paymentType, kasaId, user!.userId]
    );
    await logAudit({
      tenantId, userId: user!.userId, username: user!.username, action: input.kind === "ODEME" ? "supplier.payment" : "supplier.opening",
      tableName: "supplier_ledger_entries", recordId: rows[0].id,
      detail: `${supplier.rows[0].name}: ${SUPPLIER_ENTRY_LABELS[input.kind]} ${formatCurrency(input.amount)}`,
    });
    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (error) {
    if (error instanceof PurchaseInputError) return NextResponse.json({ error: error.messages[0], errors: error.messages }, { status: 400 });
    if (error instanceof InvalidKasaError || error instanceof BillConflictError) return NextResponse.json({ error: error.message }, { status: 400 });
    if ((error as { code?: string }).code === "23505") {
      return NextResponse.json({ error: "Bu tedarikçinin açılış bakiyesi zaten var. Değiştirmek için ekstreden silip yeniden girin." }, { status: 409 });
    }
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
