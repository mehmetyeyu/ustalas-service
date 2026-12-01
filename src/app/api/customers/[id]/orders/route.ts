import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";

// Müşteriler ekranındaki "Siparişler" görünümü için — orders.customer_name
// serbest metin olduğundan (FK değil) müşterinin adıyla eşleştirilir. Liste
// sipariş bazlıdır (order_services satır bazlı değil) — her sipariş tek satır.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  // Bu uç, siparişlerin tutar/ödeme tipi gibi finansal alanlarını döndürüyor —
  // sadece customers.view yeterli görülürse, orders.view'ı olmayan bir
  // kullanıcı müşteri ekranı üzerinden sipariş finansallarını görebilirdi.
  // İkisi de gerekli (bkz. güvenlik testi bulgusu).
  if (!hasPermission(user, "customers.view") || !hasPermission(user, "orders.view")) {
    return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  }

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const customerResult = await pool.query<{ name: string }>(
      "SELECT name FROM customers WHERE id = $1 AND tenant_id = $2",
      [id, user.tenantId]
    );
    if (customerResult.rows.length === 0) {
      return NextResponse.json({ error: "Müşteri bulunamadı." }, { status: 404 });
    }

    const ordersResult = await pool.query(
      `SELECT id, custom_order_no, plate, total_amount, paid_amount, status, payment_type, created_at, driver_name
       FROM orders WHERE customer_name = $1 AND tenant_id = $2
       ORDER BY created_at DESC`,
      [customerResult.rows[0].name, user.tenantId]
    );

    return NextResponse.json(ordersResult.rows);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
