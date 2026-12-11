import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { ParsedProductRow } from "@/lib/productsExcel";
import { upsertDirectoryNames } from "@/lib/directories";
import { invalidBody, readJson } from "@/lib/apiBody";
import { PRODUCT_DATED_CONFLICT, PRODUCT_NODATE_CONFLICT } from "@/lib/productConflict";

const MAX_BATCH_SIZE = 200;

// Dosyada Konum sütunu yok: satırlar konumsuz (NULL) partiye yazılır ya da
// onu günceller (çakışma hedefleri: src/lib/productConflict.ts).

// Üretim Haftası/Yılı olan satırlar: belirli bir partiyi hedefler, tüm alanlar
// (Dışa Aktar'dan düzenlenip geri yüklenen tam veri olduğu varsayılarak) olduğu
// gibi yazılır.
async function upsertDatedBatches(tenantId: number, rows: ParsedProductRow[]) {
  if (rows.length === 0) return;
  const values: (string | number | null)[] = [];
  const placeholders = rows.map((r, i) => {
    const base = i * 11;
    values.push(
      tenantId, r.code, r.brand, r.size_desc, r.season, r.supplier,
      r.production_week, r.production_year, r.purchase_price, r.sale_price, r.stock_qty
    );
    return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11})`;
  });
  await pool.query(
    `INSERT INTO products (tenant_id, code, brand, size_desc, season, supplier, production_week, production_year, purchase_price, sale_price, stock_qty)
     VALUES ${placeholders.join(",")}
     ${PRODUCT_DATED_CONFLICT} DO UPDATE SET
       brand=EXCLUDED.brand, size_desc=EXCLUDED.size_desc, season=EXCLUDED.season,
       supplier=EXCLUDED.supplier, purchase_price=EXCLUDED.purchase_price, sale_price=EXCLUDED.sale_price,
       stock_qty=EXCLUDED.stock_qty, updated_at=CURRENT_TIMESTAMP`,
    values
  );
}

// Üretim Haftası/Yılı olmayan satırlar: kaynak envanter sistemindeki "temel"
// satırı (Kod'a göre tek) hedefler. Sadece Marka/Ebat/Stok güncellenir; Mevsim/
// Model/Tedarikçi/fiyatlar bu formatta olmadığından mevcut değer korunur (COALESCE).
async function upsertBaseRows(tenantId: number, rows: ParsedProductRow[]) {
  if (rows.length === 0) return;
  const values: (string | number | null)[] = [];
  const placeholders = rows.map((r, i) => {
    const base = i * 11;
    values.push(
      tenantId, r.code, r.brand, r.size_desc, r.season, r.supplier,
      null, null, r.purchase_price, r.sale_price, r.stock_qty
    );
    return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11})`;
  });
  await pool.query(
    `INSERT INTO products (tenant_id, code, brand, size_desc, season, supplier, production_week, production_year, purchase_price, sale_price, stock_qty)
     VALUES ${placeholders.join(",")}
     ${PRODUCT_NODATE_CONFLICT} DO UPDATE SET
       brand=EXCLUDED.brand, size_desc=EXCLUDED.size_desc, stock_qty=EXCLUDED.stock_qty,
       season=COALESCE(EXCLUDED.season, products.season),
       supplier=COALESCE(EXCLUDED.supplier, products.supplier),
       purchase_price=COALESCE(EXCLUDED.purchase_price, products.purchase_price),
       sale_price=COALESCE(EXCLUDED.sale_price, products.sale_price),
       updated_at=CURRENT_TIMESTAMP`,
    values
  );
}

export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "products.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const body = await readJson(request);
    if (!body) return invalidBody();
    const rows = body.rows as ParsedProductRow[] | undefined;

    if (!Array.isArray(rows) || rows.length === 0) {
      return NextResponse.json({ error: "Aktarılacak satır bulunamadı." }, { status: 400 });
    }
    if (rows.length > MAX_BATCH_SIZE) {
      return NextResponse.json({ error: `Bir seferde en fazla ${MAX_BATCH_SIZE} satır gönderilebilir.` }, { status: 400 });
    }

    // Aynı istekte aynı anahtar (kod+hafta/yıl+tedarikçi) iki kez gelirse son kaydı
    // tut — farklı tedarikçiden gelen aynı kod+hafta/yıl ayrı parti sayılır.
    let skipped = 0;
    const dated = new Map<string, ParsedProductRow>();
    const base = new Map<string, ParsedProductRow>();
    for (const r of rows) {
      const code = r?.code != null ? String(r.code).trim() : "";
      if (!code) { skipped++; continue; }
      const row = { ...r, code };
      if (row.production_year != null && row.production_week != null) {
        dated.set(`${code}|${row.production_year}|${row.production_week}|${row.supplier ?? ""}`, row);
      } else {
        base.set(code, row);
      }
    }

    await upsertDirectoryNames(pool, "suppliers", user.tenantId!, rows.map((r) => r.supplier));
    await upsertDatedBatches(user.tenantId!, Array.from(dated.values()));
    await upsertBaseRows(user.tenantId!, Array.from(base.values()));

    const imported = dated.size + base.size;
    return NextResponse.json({ imported, skipped });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
