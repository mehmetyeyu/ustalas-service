import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { validateManualLedgerInput, InvalidLedgerInputError } from "@/lib/customerLedger";
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";

// Müşteriler ekranındaki "Tahsilat Al / Borç Ekle" — bağımsız bir cari
// hareketi (herhangi bir siparişe bağlı DEĞİL, bkz. src/lib/customerLedger.ts
// dosya başı yorumu: KOBİ muhasebe pratiğinde tahsilat belirli bir faturaya
// değil genel bakiyeye karşı düşer). Doğrulama kuralları (yön/tutar/ödeme
// şekli) src/lib/customerLedger.ts'teki validateManualLedgerInput'ta — bu
// dosyanın kardeşi [entryId]/route.ts (PUT/DELETE) ile TEK ortak kaynak.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "customers.manage_balance")) {
    return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  }

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const body = await readJson(request);
    if (!body) return invalidBody();

    let input;
    let kasaId: number | null;
    try {
      input = await validateManualLedgerInput(body, user.tenantId!);
      kasaId = await resolveKasaId(pool, user.tenantId!, input.paymentType, input.kasaId);
    } catch (err) {
      if (err instanceof InvalidLedgerInputError || err instanceof InvalidKasaError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    const customerResult = await pool.query<{ id: number; name: string }>(
      "SELECT id, name FROM customers WHERE id = $1 AND tenant_id = $2",
      [id, user.tenantId]
    );
    if (customerResult.rows.length === 0) {
      return NextResponse.json({ error: "Müşteri bulunamadı." }, { status: 404 });
    }

    const result = await pool.query<{ id: number }>(
      `INSERT INTO customer_ledger_entries
         (tenant_id, customer_id, entry_type, direction, amount, payment_type, entry_date, note, created_by, kasa_id)
       VALUES ($1, $2, 'MANUEL', $3, $4, $5, COALESCE($6::date, CURRENT_DATE), $7, $8, $9)
       RETURNING id`,
      [
        user.tenantId, id, input.direction, input.amount,
        input.paymentType, input.entryDate, input.note, user.userId, kasaId,
      ]
    );

    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: "customer.ledger_add", tableName: "customer_ledger_entries", recordId: result.rows[0].id,
      detail: `Müşteri: ${customerResult.rows[0].name}, ${input.direction === 1 ? "Borç" : "Tahsilat"}: ${input.amount} (${input.paymentType})`,
    });

    return NextResponse.json({ id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
