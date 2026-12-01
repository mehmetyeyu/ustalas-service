import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { accountingGuard } from "@/lib/purchasesServer";

// Alış faturası satırındaki ürün seçici: kod, ebat, marka ya da modelle parti
// (products satırı) arar. Stoğu 0 olan partiler de gelir — fatura onları
// yeniden doldurur. Yeni ürün ise Ürünler sayfasından açılır.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "purchases.create");
  if (denied) return denied;
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json([]);
  const like = `%${q.toLocaleLowerCase("tr-TR").replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  try {
    const { rows } = await pool.query(
      `SELECT id, code, brand, model_name, size_desc, season, location, supplier, production_week, production_year,
              stock_qty, purchase_price::float AS purchase_price
       FROM products
       WHERE tenant_id = $1 AND (LOWER(code) LIKE $2 OR LOWER(COALESCE(size_desc, '')) LIKE $2
         OR LOWER(COALESCE(brand, '')) LIKE $2 OR LOWER(COALESCE(model_name, '')) LIKE $2)
       ORDER BY code, location NULLS FIRST, production_year DESC NULLS LAST, id DESC
       LIMIT 20`,
      [user!.tenantId, like]
    );
    return NextResponse.json(rows);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
