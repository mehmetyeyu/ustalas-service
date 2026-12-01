import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { upsertDirectoryNames } from "@/lib/directories";
import { normalizeYear } from "@/lib/productsExcel";
import { syncSingleStockEntryPrice, syncMinStockThreshold } from "@/lib/productStock";
import { toNullableNumber, toNullableText } from "@/lib/formValues";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";

// Sipariş Düzelt ekranında, zaten bir partiye bağlı (product_id dolu) bir
// satırın güncel stok durumunu öğrenmek için kullanılır — stok Girişi/Çıkışı
// bağımsız, tek bir partinin gerçek anlık stock_qty'sini döner (0 dahil;
// /api/products/stock-batches'in aksine sıfır stoklu partiyi de gösterir).
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "orders.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const result = await pool.query(
      "SELECT id, stock_qty FROM products WHERE id = $1 AND tenant_id = $2",
      [id, user.tenantId]
    );
    if (result.rows.length === 0) {
      return NextResponse.json({ error: "Ürün bulunamadı." }, { status: 404 });
    }
    return NextResponse.json(result.rows[0]);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "products.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const body = await readJson(request);
    if (!body) return invalidBody();
    const {
      code, brand, size_desc, season, supplier, location, barcode, production_week, production_year,
      purchase_price, sale_price, stock_qty, product_type, width_mm, profile_pct, rim_diameter, tread_depth_mm,
      model_name, load_speed_index, eu_fuel_class, eu_wet_grip_class, eu_noise_db, eu_noise_class,
      rim_size, pcd, offset_et, min_stock_threshold,
    } = body;
    const productTypeVal = product_type || null;
    const widthMmVal = toNullableNumber(width_mm);
    const profilePctVal = toNullableNumber(profile_pct);
    const rimDiameterVal = toNullableText(rim_diameter);
    const treadDepthVal = toNullableNumber(tread_depth_mm);
    const modelNameVal = toNullableText(model_name);
    const loadSpeedIndexVal = toNullableText(load_speed_index);
    const euFuelClassVal = toNullableText(eu_fuel_class);
    const euWetGripClassVal = toNullableText(eu_wet_grip_class);
    const euNoiseDbVal = toNullableNumber(eu_noise_db);
    const euNoiseClassVal = toNullableNumber(eu_noise_class);
    const rimSizeVal = toNullableText(rim_size);
    const pcdVal = toNullableText(pcd);
    const offsetEtVal = toNullableText(offset_et);
    const minStockThresholdVal = toNullableNumber(min_stock_threshold);

    if (!code || !String(code).trim()) {
      return NextResponse.json({ error: "Ürün kodu zorunludur." }, { status: 400 });
    }

    if (purchase_price != null && purchase_price !== "" && (!Number.isFinite(Number(purchase_price)) || Number(purchase_price) < 0)) {
      return NextResponse.json({ error: "Geçersiz alış fiyatı." }, { status: 400 });
    }
    if (sale_price != null && sale_price !== "" && (!Number.isFinite(Number(sale_price)) || Number(sale_price) < 0)) {
      return NextResponse.json({ error: "Geçersiz satış fiyatı." }, { status: 400 });
    }
    if (stock_qty != null && stock_qty !== "" && (!Number.isFinite(Number(stock_qty)) || Number(stock_qty) < 0)) {
      return NextResponse.json({ error: "Geçersiz stok miktarı." }, { status: 400 });
    }

    if (supplier) await upsertDirectoryNames(pool, "suppliers", user.tenantId!, [supplier]);

    // Düzenlenmek istenen parti gerçekten bu firmaya mı ait — bir sonraki
    // adımların (birleştirme/silme) yanlış firmanın satırına dokunmaması için.
    const ownershipCheck = await pool.query("SELECT id FROM products WHERE id = $1 AND tenant_id = $2", [id, user.tenantId]);
    if (ownershipCheck.rowCount === 0) {
      return NextResponse.json({ error: "Ürün bulunamadı." }, { status: 404 });
    }

    const trimmedCode = String(code).trim();
    const isDated = production_week != null && production_week !== "" && production_year != null && production_year !== "";
    const yearVal = isDated ? normalizeYear(Number(production_year)) : null;
    const supplierVal = supplier || null;
    const locationVal = location || null;
    const qty = Number(stock_qty) || 0;

    // Düzenlenen partiyi başka bir mevcut partiyle aynı kimliğe (kod+hafta/yılı+
    // tedarikçi+konum) getirirseniz, iki ayrı satır olarak çakışmak yerine
    // BİRLEŞTİRİLİR: stok toplanır, fiyat geçmişi hedef partiye taşınır, bu
    // satır silinir.
    const targetResult = isDated
      ? await pool.query(
          `SELECT * FROM products WHERE tenant_id=$1 AND code=$2 AND production_year=$3 AND production_week=$4 AND COALESCE(supplier,'')=COALESCE($5,'') AND COALESCE(location,'')=COALESCE($6,'') AND id != $7`,
          [user.tenantId, trimmedCode, yearVal, production_week, supplierVal, locationVal, id]
        )
      : await pool.query(
          `SELECT * FROM products WHERE tenant_id=$1 AND code=$2 AND production_year IS NULL AND COALESCE(location,'')=COALESCE($3,'') AND id != $4`,
          [user.tenantId, trimmedCode, locationVal, id]
        );

    if (targetResult.rowCount && targetResult.rowCount > 0) {
      const target = targetResult.rows[0];
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const merged = await client.query(
          `UPDATE products SET
            brand=$1, size_desc=$2, season=$3, purchase_price=$4, sale_price=$5,
            stock_qty=stock_qty + $6, barcode=COALESCE($7, barcode),
            product_type=COALESCE($8, product_type), width_mm=COALESCE($9, width_mm),
            profile_pct=COALESCE($10, profile_pct), rim_diameter=COALESCE($11, rim_diameter),
            tread_depth_mm=COALESCE($12, tread_depth_mm),
            model_name=COALESCE($15, model_name), load_speed_index=COALESCE($16, load_speed_index),
            eu_fuel_class=COALESCE($17, eu_fuel_class), eu_wet_grip_class=COALESCE($18, eu_wet_grip_class),
            eu_noise_db=COALESCE($19, eu_noise_db), eu_noise_class=COALESCE($20, eu_noise_class),
            rim_size=COALESCE($21, rim_size), pcd=COALESCE($22, pcd), offset_et=COALESCE($23, offset_et),
            min_stock_threshold=COALESCE($24, min_stock_threshold), updated_at=CURRENT_TIMESTAMP
           WHERE id=$13 AND tenant_id=$14 RETURNING *`,
          [
            brand || null, size_desc || null, season || null, purchase_price ?? null, sale_price ?? null, qty,
            barcode ? String(barcode).trim() : null, productTypeVal, widthMmVal, profilePctVal, rimDiameterVal, treadDepthVal,
            target.id, user.tenantId,
            modelNameVal, loadSpeedIndexVal, euFuelClassVal, euWetGripClassVal, euNoiseDbVal, euNoiseClassVal,
            rimSizeVal, pcdVal, offsetEtVal, minStockThresholdVal,
          ]
        );
        await client.query(`UPDATE product_stock_entries SET product_id=$1 WHERE product_id=$2 AND tenant_id=$3`, [target.id, id, user.tenantId]);
        // Bu partiye bağlı geçmiş satışlar da hedefe taşınır — aksi hâlde
        // silinen partinin product_id'si (ON DELETE SET NULL) NULL'a düşer ve
        // o satışlar Malzeme Hareketleri'nden (INNER JOIN products) kaybolur.
        await client.query(`UPDATE order_services SET product_id=$1 WHERE product_id=$2 AND tenant_id=$3`, [target.id, id, user.tenantId]);
        await client.query(`DELETE FROM products WHERE id=$1 AND tenant_id=$2`, [id, user.tenantId]);
        await syncMinStockThreshold(client, user.tenantId!, merged.rows[0].code, merged.rows[0].min_stock_threshold, merged.rows[0].id);
        await client.query("COMMIT");
        return NextResponse.json(merged.rows[0]);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }

    const result = await pool.query(
      `UPDATE products SET
        code=$1, brand=$2, size_desc=$3, season=$4, supplier=$5, location=$6,
        production_week=$7, production_year=$8, purchase_price=$9, sale_price=$10, stock_qty=$11, barcode=$12,
        product_type=$13, width_mm=$14, profile_pct=$15, rim_diameter=$16, tread_depth_mm=$17,
        model_name=$20, load_speed_index=$21, eu_fuel_class=$22, eu_wet_grip_class=$23,
        eu_noise_db=$24, eu_noise_class=$25, rim_size=$26, pcd=$27, offset_et=$28, min_stock_threshold=$29,
        updated_at=CURRENT_TIMESTAMP
       WHERE id=$18 AND tenant_id=$19 RETURNING *`,
      [
        trimmedCode, brand || null, size_desc || null, season || null, supplierVal, locationVal,
        isDated ? production_week : null, yearVal, purchase_price ?? null, sale_price ?? null, qty,
        barcode ? String(barcode).trim() : null, productTypeVal, widthMmVal, profilePctVal, rimDiameterVal, treadDepthVal,
        id, user.tenantId,
        modelNameVal, loadSpeedIndexVal, euFuelClassVal, euWetGripClassVal, euNoiseDbVal, euNoiseClassVal,
        rimSizeVal, pcdVal, offsetEtVal, minStockThresholdVal,
      ]
    );

    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Ürün bulunamadı." }, { status: 404 });
    }

    await syncMinStockThreshold(pool, user.tenantId!, result.rows[0].code, result.rows[0].min_stock_threshold, result.rows[0].id);

    // bkz. src/lib/productStock.ts syncSingleStockEntryPrice — tek girişte
    // senkronlar, birden fazla giriş varsa gerçek maliyet geçmişini korumak
    // için bilerek dokunmaz.
    if (purchase_price != null && purchase_price !== "") {
      await syncSingleStockEntryPrice(pool, user.tenantId!, Number(id), Number(purchase_price), sale_price != null && sale_price !== "" ? Number(sale_price) : null);
    }

    return NextResponse.json(result.rows[0]);
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      const constraint = "constraint" in error ? String(error.constraint) : "";
      if (constraint.includes("barcode")) {
        return NextResponse.json({ error: "Bu barkod başka bir üründe zaten kayıtlı." }, { status: 409 });
      }
      return NextResponse.json({ error: "Bu kod, üretim haftası/yılı ve tedarikçiye sahip bir parti zaten mevcut." }, { status: 409 });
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
  if (!hasPermission(user, "products.delete")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const result = await pool.query("DELETE FROM products WHERE id = $1 AND tenant_id = $2 RETURNING id", [id, user.tenantId]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Ürün bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
