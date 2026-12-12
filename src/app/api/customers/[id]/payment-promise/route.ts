import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser, type JwtPayload } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import { formatDayTR, parsePaymentPromiseInput, PromiseInputError } from "@/lib/paymentPromise";

// Müşterinin ödeme sözü (tek aktif söz, bkz. database/schema.sql
// customers.payment_promise_* ve src/lib/paymentPromise.ts).
// PUT: oluştur/güncelle { date, amount?, note? } · DELETE: temizle.
// Söz para hareketi değildir (cariye yazmaz) — tahsilatı giren (Cari Bakiye
// Yönetimi) ya da müşteriyi düzenleyebilen personel girebilir.
function canManagePromise(user: JwtPayload): boolean {
  return hasPermission(user, "customers.edit") || hasPermission(user, "customers.manage_balance");
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!canManagePromise(user)) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  const { id } = await params;
  const customerId = parseDbId(id);
  if (!customerId) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
  const body = await readJson(request);
  if (!body) return invalidBody();

  let input;
  try {
    input = parsePaymentPromiseInput(body, todayIstanbul());
  } catch (err) {
    if (err instanceof PromiseInputError) return NextResponse.json({ error: err.message }, { status: 400 });
    throw err;
  }

  try {
    const result = await pool.query<{ name: string; had_promise: boolean }>(
      `UPDATE customers c
          SET payment_promise_date = $3, payment_promise_amount = $4, payment_promise_note = $5, payment_promise_set_at = NOW()
         FROM (SELECT id, payment_promise_date IS NOT NULL AS had_promise FROM customers WHERE id = $1 AND tenant_id = $2) old
        WHERE c.id = old.id AND c.tenant_id = $2
        RETURNING c.name, old.had_promise`,
      [customerId, user.tenantId, input.date, input.amount, input.note]
    );
    const row = result.rows[0];
    if (!row) return NextResponse.json({ error: "Müşteri bulunamadı." }, { status: 404 });

    await logAudit({
      tenantId: user.tenantId!, userId: user.userId, username: user.username,
      action: row.had_promise ? "customer.promise_update" : "customer.promise_set",
      tableName: "customers", recordId: customerId,
      detail: `Müşteri: ${row.name}, Ödeme günü: ${formatDayTR(input.date)}${input.amount != null ? `, ${formatCurrency(input.amount)}` : ""}${input.note ? ` (${input.note})` : ""}`,
    });
    return NextResponse.json({ payment_promise: input });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!canManagePromise(user)) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  const { id } = await params;
  const customerId = parseDbId(id);
  if (!customerId) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });

  try {
    const result = await pool.query<{ name: string; old_date: string | null }>(
      `UPDATE customers c
          SET payment_promise_date = NULL, payment_promise_amount = NULL, payment_promise_note = NULL, payment_promise_set_at = NULL
         FROM (SELECT id, payment_promise_date::text AS old_date FROM customers WHERE id = $1 AND tenant_id = $2) old
        WHERE c.id = old.id AND c.tenant_id = $2
        RETURNING c.name, old.old_date`,
      [customerId, user.tenantId]
    );
    const row = result.rows[0];
    if (!row) return NextResponse.json({ error: "Müşteri bulunamadı." }, { status: 404 });
    if (row.old_date) {
      await logAudit({
        tenantId: user.tenantId!, userId: user.userId, username: user.username,
        action: "customer.promise_clear", tableName: "customers", recordId: customerId,
        detail: `Müşteri: ${row.name}, kaldırılan ödeme günü: ${formatDayTR(row.old_date)}`,
      });
    }
    return NextResponse.json({ payment_promise: null });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
