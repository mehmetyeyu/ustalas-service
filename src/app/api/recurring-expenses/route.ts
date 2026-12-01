import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { canSeeSalaries, maskExpenseRow } from "@/lib/salaryPrivacy";
import { resolveKasaId, InvalidKasaError } from "@/lib/kasalar";
import { invalidBody, readJson } from "@/lib/apiBody";

export async function GET() {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.view")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const result = await pool.query(
      `SELECT id, category, description, amount::float AS amount, payment_type, is_active, kasa_id
       FROM recurring_expenses
       WHERE tenant_id = $1
       ORDER BY is_active DESC, category`,
      [user.tenantId]
    );
    // Maaş gizliliği (src/lib/salaryPrivacy.ts).
    return NextResponse.json(canSeeSalaries(user) ? result.rows : result.rows.map(maskExpenseRow));
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.create")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { category, description, amount, payment_type, kasa_id } = reqBody;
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
      `INSERT INTO recurring_expenses (tenant_id, category, description, amount, payment_type, kasa_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [
        user.tenantId,
        String(category).trim(),
        description ? String(description).trim() : null,
        amountValue,
        trimmedPaymentType,
        resolvedKasaId,
      ]
    );
    return NextResponse.json({ id: result.rows[0].id }, { status: 201 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
