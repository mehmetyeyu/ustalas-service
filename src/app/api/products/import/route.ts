import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { ParsedProductRow } from "@/lib/productsExcel";
import { upsertDirectoryNames } from "@/lib/directories";
import { invalidBody, readJson } from "@/lib/apiBody";
import { PRODUCT_DATED_CONFLICT, PRODUCT_NODATE_CONFLICT } from "@/lib/productConflict";

const MAX_BATCH_SIZE = 200;

// Konum sütunu boşsa (ya da dosyada yoksa) satır konumsuz (NULL) partiye
// yazılır ya da onu günceller; doluysa o konumdaki partiye (çakışma
// hedefleri: src/lib/productConflict.ts).

// Üretim Haftası/Yılı olan satırlar: belirli bir partiyi hedefler, tüm alanlar
// (Dışa Aktar'dan düzenlenip geri yüklenen tam veri olduğu varsayılarak) olduğu
// gibi yazılır.
async function upsertDatedBatches(tenantId: number, rows: ParsedProductRow[]) {
  if (rows.length === 0) return;
  const values: (string | number | null)[] = [];
  const placeholders = rows.map((r, i) => {
    const base = i * 12;
    values.push(
      tenantId, r.code, r.brand, r.size_desc, r.season, r.supplier,
      r.production_week, r.production_year, r.purchase_price, r.sale_price, r.stock_qty, r.location
    );
    return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12})`;
  });
  await pool.query(
    `INSERT INTO products (tenant_id, code, brand, size_desc, season, supplier, production_week, production_year, purchase_price, sale_price, stock_qty, location)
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
    const base = i * 12;
    values.push(
      tenantId, r.code, r.brand, r.size_desc, r.season, r.supplier,
      null, null, r.purchase_price, r.sale_price, r.stock_qty, r.location
    );
    return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},$${base + 5},$${base + 6},$${base + 7},$${base + 8},$${base + 9},$${base + 10},$${base + 11},$${base + 12})`;
  });
  await pool.query(
    `INSERT INTO products (tenant_id, code, brand, size_desc, season, supplier, production_week, production_year, purchase_price, sale_price, stock_qty, location)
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

    // Aynı istekte aynı anahtar (kod+hafta/yıl+tedarikçi+konum) iki kez gelirse
    // son kaydı tut — farklı tedarikçi/konumdaki aynı kod+hafta/yıl ayrı partidir.
    let skipped = 0;
    const dated = new Map<string, ParsedProductRow>();
    const base = new Map<string, ParsedProductRow>();
    for (const r of rows) {
      const code = r?.code != null ? String(r.code).trim() : "";
      if (!code) { skipped++; continue; }
      // Eski istemciler location göndermez → konumsuz parti (önceki davranış).
      const location = typeof r.location === "string" && r.location.trim() ? r.location.trim().slice(0, 50) : null;
      const row = { ...r, code, location };
      if (row.production_year != null && row.production_week != null) {
        dated.set(`${code}|${row.production_year}|${row.production_week}|${row.supplier ?? ""}|${location ?? ""}`, row);
      } else {
        base.set(`${code}|${location ?? ""}`, row);
      }
    }

    // normalizeYear'dan önce açılmış eski partilerde yıl iki haneli (26)
    // saklanmış olabilir; dosyadaki "08/26" artık 2026 okunur. O partinin
    // 2026'lı bir eşi yoksa satır eski partiyi güncellesin, yanına ikinci
    // bir kopya açılmasın (Dışa Aktar → geri yükle).
    const datedRows = Array.from(dated.values());
    if (datedRows.length > 0) {
      const legacy = await pool.query<{ code: string; production_year: number; production_week: number; supplier: string; location: string }>(
        `SELECT code, production_year, production_week, COALESCE(supplier, '') AS supplier, COALESCE(location, '') AS location
         FROM products WHERE tenant_id = $1 AND code = ANY($2::varchar[]) AND production_year IS NOT NULL`,
        [user.tenantId, [...new Set(datedRows.map((r) => r.code))]]
      );
      const key = (code: string, y: number, w: number, s: string | null, l: string | null) => `${code}|${y}|${w}|${s ?? ""}|${l ?? ""}`;
      const existing = new Set(legacy.rows.map((p) => key(p.code, p.production_year, p.production_week, p.supplier, p.location)));
      for (const r of datedRows) {
        const y = r.production_year!, w = r.production_week!;
        if (y >= 2000 && y < 2100 && !existing.has(key(r.code, y, w, r.supplier, r.location)) && existing.has(key(r.code, y - 2000, w, r.supplier, r.location))) {
          r.production_year = y - 2000;
        }
      }
    }

    await upsertDirectoryNames(pool, "suppliers", user.tenantId!, rows.map((r) => r.supplier));
    await upsertDatedBatches(user.tenantId!, datedRows);
    await upsertBaseRows(user.tenantId!, Array.from(base.values()));

    const imported = dated.size + base.size;
    return NextResponse.json({ imported, skipped });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
