import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { validateManualLedgerInput, InvalidLedgerInputError } from "@/lib/customerLedger";
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";

// Bir "Tahsilat Al / Borç Ekle" (MANUEL) kaydını düzeltir/siler — SIPARIS
// tipi kayıtlar buradan asla elle değiştirilemez, onlar syncOrderLedger
// tarafından ilgili siparişin kendisi düzenlenince/silinince otomatik
// yönetilir (bkz. src/lib/customerLedger.ts). Doğrulama kuralları kardeş
// POST route'uyla (../route.ts) validateManualLedgerInput üzerinden ortak.
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; entryId: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "customers.manage_balance")) {
    return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  }

  try {
    const { id, entryId } = await params;
    if (!parseDbId(id) || !parseDbId(entryId)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const body = await readJson(request);
    if (!body) return invalidBody();

    const entryCheck = await pool.query<{ entry_type: string; payment_type: string | null; customer_name: string }>(
      `SELECT cle.entry_type, cle.payment_type, c.name AS customer_name
       FROM customer_ledger_entries cle JOIN customers c ON c.id = cle.customer_id
       WHERE cle.id = $1 AND cle.customer_id = $2 AND cle.tenant_id = $3`,
      [entryId, id, user.tenantId]
    );
    if (entryCheck.rows.length === 0) {
      return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
    }
    if (entryCheck.rows[0].entry_type !== "MANUEL") {
      return NextResponse.json({ error: "Sipariş kaynaklı kayıtlar buradan düzenlenemez." }, { status: 400 });
    }

    let input;
    let kasaId: number | null;
    try {
      input = await validateManualLedgerInput(body, user.tenantId!, entryCheck.rows[0].payment_type);
      kasaId = await resolveKasaId(pool, user.tenantId!, input.paymentType, input.kasaId);
    } catch (err) {
      if (err instanceof InvalidLedgerInputError || err instanceof InvalidKasaError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    await pool.query(
      `UPDATE customer_ledger_entries
       SET direction = $1, amount = $2, payment_type = $3, entry_date = COALESCE($4::date, entry_date), note = $5, kasa_id = $6
       WHERE id = $7 AND customer_id = $8 AND tenant_id = $9`,
      [input.direction, input.amount, input.paymentType, input.entryDate, input.note, kasaId, entryId, id, user.tenantId]
    );

    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "customer.ledger_update", tableName: "customer_ledger_entries", recordId: Number(entryId),
      detail: `Müşteri: ${entryCheck.rows[0].customer_name}, ${input.direction === 1 ? "Borç" : "Tahsilat"}: ${input.amount} (${input.paymentType})`,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; entryId: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "customers.manage_balance")) {
    return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  }

  try {
    const { id, entryId } = await params;
    if (!parseDbId(id) || !parseDbId(entryId)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

    const entryCheck = await pool.query<{ entry_type: string; direction: 1 | -1; amount: string; customer_name: string }>(
      `SELECT cle.entry_type, cle.direction, cle.amount, c.name AS customer_name
       FROM customer_ledger_entries cle JOIN customers c ON c.id = cle.customer_id
       WHERE cle.id = $1 AND cle.customer_id = $2 AND cle.tenant_id = $3`,
      [entryId, id, user.tenantId]
    );
    if (entryCheck.rows.length === 0) {
      return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
    }
    if (entryCheck.rows[0].entry_type !== "MANUEL") {
      return NextResponse.json({ error: "Sipariş kaynaklı kayıtlar buradan silinemez." }, { status: 400 });
    }

    await pool.query(
      "DELETE FROM customer_ledger_entries WHERE id = $1 AND customer_id = $2 AND tenant_id = $3",
      [entryId, id, user.tenantId]
    );

    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "customer.ledger_delete", tableName: "customer_ledger_entries", recordId: Number(entryId),
      detail: `Müşteri: ${entryCheck.rows[0].customer_name}, ${entryCheck.rows[0].direction === 1 ? "Borç" : "Tahsilat"}: ${entryCheck.rows[0].amount}`,
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
