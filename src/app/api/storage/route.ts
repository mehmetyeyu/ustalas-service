import { NextRequest, NextResponse } from "next/server";
import { linkVehicle } from "@/lib/vehicles";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { getAppSettings } from "@/lib/settings";
import { parseStorageFilters, buildStorageQuery } from "@/lib/storageFilters";
import { normalizeYear } from "@/lib/productsExcel";
import { isOrderAlreadyStoredError, ORDER_ALREADY_STORED, resolveStorageOrderId, StorageOrderLinkError } from "@/lib/storageOrderLink";
import { resolveStorageTextFields } from "@/lib/storageInput";
import { nextFreeDepoNo } from "@/lib/storageDepoNo";
import { resolveStorageTireColumns, StorageTiresValidationError } from "@/lib/storageTires";
import { invalidBody, readJson } from "@/lib/apiBody";

export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "storage.view")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const page = Math.max(1, parseInt(searchParams.get("page") ?? "1") || 1);
  const limit = Math.min(500, Math.max(1, parseInt(searchParams.get("limit") ?? "20") || 20));
  const offset = (page - 1) * limit;

  const filters = parseStorageFilters(searchParams);
  // Migrasyon bootstrap'ı (bkz. schema.sql) her mevcut kullanıcıya bir
  // tenant_id atadığından burada her zaman dolu olur.
  const overdueMonths = filters.overdue ? (await getAppSettings(user.tenantId!)).storage_overdue_months : 0;
  const { where, values, orderBy } = buildStorageQuery(filters, user.tenantId!, overdueMonths);

  try {
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS total FROM storage${where}`,
      values
    );
    const total: number = countResult.rows[0].total;

    const dataResult = await pool.query(
      `SELECT * FROM storage${where}${orderBy} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset]
    );

    return NextResponse.json({ items: dataResult.rows, total, page, limit });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "storage.create")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const body = await readJson(request);
    if (!body) return invalidBody();
    const { adet } = body;
    const { depo_no, plate, customer_name, phone, mevsim, aciklama, islem_tarihi } = resolveStorageTextFields(body);

    if (!plate) {
      return NextResponse.json({ error: "Plaka zorunludur." }, { status: 400 });
    }
    if (adet != null && adet !== "" && (!Number.isFinite(Number(adet)) || Number(adet) < 0)) {
      return NextResponse.json({ error: "Geçersiz adet." }, { status: 400 });
    }

    const t = resolveStorageTireColumns(body, normalizeYear);
    const orderId = await resolveStorageOrderId(pool, user.tenantId!, body.order_id);

    if (plate && mevsim) {
      const exists = await pool.query(
        "SELECT id FROM storage WHERE plate = $1 AND mevsim = $2 AND tenant_id = $3 AND teslim_edildi = false",
        [plate, mevsim, user.tenantId]
      );
      if (exists.rows.length > 0) {
        return NextResponse.json(
          { error: `Bu plaka için zaten aktif bir ${mevsim} kaydı mevcut.` },
          { status: 409 }
        );
      }
    }

    const nextDepoNo = depo_no ?? (await nextFreeDepoNo(pool, user.tenantId!));

    const vehicleId = await linkVehicle(pool, user.tenantId!, plate);
    const result = await pool.query(
      `INSERT INTO storage (tenant_id, depo_no, plate, customer_name, phone, ebat, marka, dis_derinligi, adet, mevsim, aciklama, islem_tarihi, model_name, production_week, production_year, load_speed_index, vehicle_id, lastikler, rft, jantli, order_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING *`,
      [user.tenantId, nextDepoNo, plate, customer_name, phone, t.ebat, t.marka,
       t.dis_derinligi, t.adet, mevsim, aciklama, islem_tarihi,
       t.model_name, t.production_week, t.production_year, t.load_speed_index, vehicleId, t.lastikler, t.rft, t.jantli, orderId]
    );

    return NextResponse.json(result.rows[0], { status: 201 });
  } catch (error: unknown) {
    if (error instanceof StorageTiresValidationError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof StorageOrderLinkError) return NextResponse.json({ error: error.message }, { status: error.status });
    if (isOrderAlreadyStoredError(error)) return NextResponse.json({ error: ORDER_ALREADY_STORED }, { status: 409 });
    // Eşzamanlı iki POST aynı boş depo nosunu hesaplayabilir — bu durumda
    // storage_active_depo_no_unique kısıtı ikincisini engeller, kullanıcı
    // sessizce üzerine yazma yerine tekrar denemeye yönlendirilir.
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "Bu depo no az önce kullanıldı, tekrar deneyin." }, { status: 409 });
    }
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
