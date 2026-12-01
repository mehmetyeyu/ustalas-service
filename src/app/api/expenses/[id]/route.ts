import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { parseDbId } from "@/lib/employees";
import { LOCKED_SALARY_ERROR, canSeeSalaries, isLockedSalaryRow } from "@/lib/salaryPrivacy";

const PURCHASE_BILL_EXPENSE_ERROR = "Bu masraf bir alış faturasından geliyor; değiştirmek için faturayı silip yeniden girin.";
async function isPurchaseBillExpense(id: string, tenantId: number): Promise<boolean> {
  const { rows } = await pool.query("SELECT 1 FROM expenses WHERE id = $1 AND tenant_id = $2 AND purchase_bill_id IS NOT NULL", [id, tenantId]);
  return rows.length > 0;
}
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { invalidBody, readJson } from "@/lib/apiBody";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    // Geçersiz/taşan id 404 — Postgres'e gitse 500 olurdu.
    if (parseDbId(id) === null) return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
    // Maaş gizliliği: personel maskelenmiş maaş satırını değiştiremez.
    if (!canSeeSalaries(user) && (await isLockedSalaryRow(pool, "expenses", id, user.tenantId!))) {
      return NextResponse.json({ error: LOCKED_SALARY_ERROR }, { status: 403 });
    }
    // Alış faturasından gelen masraf yalnızca fatura silinerek değişir.
    if (await isPurchaseBillExpense(id, user.tenantId!)) {
      return NextResponse.json({ error: PURCHASE_BILL_EXPENSE_ERROR }, { status: 409 });
    }
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { expense_date, category, description, amount, payment_type, kasa_id } = reqBody;

    if (!expense_date || !String(expense_date).trim()) {
      return NextResponse.json({ error: "Tarih zorunludur." }, { status: 400 });
    }
    if (!category || !String(category).trim()) {
      return NextResponse.json({ error: "Kategori zorunludur." }, { status: 400 });
    }
    const amountValue = Number(amount);
    if (!Number.isFinite(amountValue) || amountValue <= 0) {
      return NextResponse.json({ error: "Geçersiz tutar." }, { status: 400 });
    }
    const trimmedPaymentType = payment_type ? String(payment_type).trim() : null;
    let resolvedKasaId: number | null;
    try {
      resolvedKasaId = await resolveKasaId(pool, user.tenantId!, trimmedPaymentType, kasa_id);
    } catch (err) {
      if (err instanceof InvalidKasaError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    }

    const result = await pool.query(
      `UPDATE expenses SET expense_date = $1, category = $2, description = $3, amount = $4, payment_type = $5, kasa_id = $6
       WHERE id = $7 AND tenant_id = $8`,
      [
        expense_date,
        String(category).trim(),
        description ? String(description).trim() : null,
        amountValue,
        trimmedPaymentType,
        resolvedKasaId,
        id,
        user.tenantId,
      ]
    );
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Masraf bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.delete")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    // Geçersiz/taşan id 404 — Postgres'e gitse 500 olurdu.
    if (parseDbId(id) === null) return NextResponse.json({ error: "Kayıt bulunamadı." }, { status: 404 });
    // Maaş gizliliği: personel maskelenmiş maaş satırını değiştiremez.
    if (!canSeeSalaries(user) && (await isLockedSalaryRow(pool, "expenses", id, user.tenantId!))) {
      return NextResponse.json({ error: LOCKED_SALARY_ERROR }, { status: 403 });
    }
    // Alış faturasından gelen masraf yalnızca fatura silinerek değişir.
    if (await isPurchaseBillExpense(id, user.tenantId!)) {
      return NextResponse.json({ error: PURCHASE_BILL_EXPENSE_ERROR }, { status: 409 });
    }
    const result = await pool.query("DELETE FROM expenses WHERE id = $1 AND tenant_id = $2", [id, user.tenantId]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Masraf bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
