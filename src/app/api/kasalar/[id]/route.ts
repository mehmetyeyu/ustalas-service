import { NextRequest, NextResponse } from "next/server";
import { parseDbId } from "@/lib/employees";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getAppSettings } from "@/lib/settings";
import { isValidPaymentType, flatPaymentOptions } from "@/lib/paymentTypes";
import { applyKasaLinkChange } from "@/lib/kasalar";
import { invalidBody, readJson } from "@/lib/apiBody";

class InvalidLinkedPaymentTypeError extends Error {}
class InvalidCurrencyError extends Error {}

// Bkz. src/app/api/kasalar/route.ts (POST) — aynı doğrulama, iki dosyada
// ayrı tutulan küçük bir yardımcı (paylaşılan bir lib'e taşımayı gerektirecek
// kadar büyük değil).
async function validateLinkedPaymentType(tenantId: number, linkedPaymentType: unknown, currency: string): Promise<string | null> {
  if (linkedPaymentType == null || linkedPaymentType === "") return null;
  if (currency !== "TRY") {
    throw new InvalidLinkedPaymentTypeError("Döviz kasası bir ödeme tipine bağlanamaz.");
  }
  const trimmed = String(linkedPaymentType).trim();
  if (trimmed === "Nakit" || trimmed === "Cari") {
    throw new InvalidLinkedPaymentTypeError("Bu ödeme tipi bir kasaya bağlanamaz.");
  }
  const { payment_types } = await getAppSettings(tenantId);
  if (!isValidPaymentType(trimmed, flatPaymentOptions(payment_types))) {
    throw new InvalidLinkedPaymentTypeError("Geçersiz ödeme tipi.");
  }
  return trimmed;
}

function validateCurrency(currency: unknown): string {
  if (currency == null || currency === "") return "TRY";
  const trimmed = String(currency).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(trimmed)) {
    throw new InvalidCurrencyError("Geçersiz para birimi kodu (3 harf olmalı, ör. USD).");
  }
  return trimmed;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "kasa.manage")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    // Geçersiz/taşan id 404 — Postgres'e gitse 500 olurdu.
    if (parseDbId(id) === null) return NextResponse.json({ error: "Kasa bulunamadı." }, { status: 404 });
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { name, linked_payment_type, currency } = reqBody;
    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: "Kasa adı zorunludur." }, { status: 400 });
    }

    let currencyValue: string;
    let linkedPaymentType: string | null;
    try {
      currencyValue = validateCurrency(currency);
      linkedPaymentType = await validateLinkedPaymentType(user.tenantId!, linked_payment_type, currencyValue);
    } catch (err) {
      if (err instanceof InvalidLinkedPaymentTypeError || err instanceof InvalidCurrencyError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<{ linked_payment_type: string | null }>(
        "SELECT linked_payment_type FROM kasalar WHERE id = $1 AND tenant_id = $2",
        [id, user.tenantId]
      );
      if (existing.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Kasa bulunamadı." }, { status: 404 });
      }
      const oldLinkedType = existing.rows[0].linked_payment_type;

      await client.query(
        "UPDATE kasalar SET name = $1, linked_payment_type = $2, currency = $3 WHERE id = $4 AND tenant_id = $5",
        [String(name).trim(), linkedPaymentType, currencyValue, id, user.tenantId]
      );
      await applyKasaLinkChange(client, user.tenantId!, Number(id), oldLinkedType, linkedPaymentType);
      await client.query("COMMIT");
      return NextResponse.json({ success: true });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      const constraint = "constraint" in error ? String(error.constraint) : "";
      if (constraint === "kasalar_tenant_linked_payment_type_unique") {
        return NextResponse.json({ error: "Bu ödeme tipi zaten başka bir kasaya bağlı." }, { status: 400 });
      }
      return NextResponse.json({ error: "Bu isimde bir kasa zaten var." }, { status: 400 });
    }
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
  if (!hasPermission(user, "kasa.manage")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    // Geçersiz/taşan id 404 — Postgres'e gitse 500 olurdu.
    if (parseDbId(id) === null) return NextResponse.json({ error: "Kasa bulunamadı." }, { status: 404 });
    const result = await pool.query("DELETE FROM kasalar WHERE id = $1 AND tenant_id = $2", [id, user.tenantId]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Kasa bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    // FK RESTRICT: bu kasaya bağlı geçmiş hareket (sipariş/masraf/Cari/manuel)
    // varsa Postgres 23503 döner — kasıtlı olarak sessizce "Atanmamış"a
    // düşürülmez (bkz. plan), kullanıcıya anlaşılır bir hata gösterilir.
    if (error && typeof error === "object" && "code" in error && error.code === "23503") {
      return NextResponse.json({ error: "Bu kasaya bağlı hareketler var, silinemez." }, { status: 400 });
    }
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
