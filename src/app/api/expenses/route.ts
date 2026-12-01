import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { createKasaResolver, InvalidKasaError } from "@/lib/kasalar";
import { isSalaryExpenseCategory } from "@/lib/employees";
import { canSeeSalaries, maskExpenseRow } from "@/lib/salaryPrivacy";
import { invalidBody, readJson } from "@/lib/apiBody";

export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.view")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const year = parseInt(searchParams.get("year") || String(new Date().getFullYear()));
  const month = parseInt(searchParams.get("month") || String(new Date().getMonth() + 1));

  // expense_date bir DATE kolonu (saat/saat dilimi yok) — Raporlar'daki
  // timestamp aralık dönüşümüne gerek yok, ayın ilk günü ile bir sonraki ayın
  // ilk günü arasındaki düz tarih string aralığı yeterli.
  const startDate = `${year}-${String(month).padStart(2, "0")}-01`;
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const endDate = `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;

  try {
    const result = await pool.query(
      `SELECT id, expense_date::text AS expense_date, category, description, amount::float AS amount, payment_type, recurring_expense_id, kasa_id, purchase_bill_id
       FROM expenses
       WHERE tenant_id = $1 AND expense_date >= $2 AND expense_date < $3
       ORDER BY expense_date DESC, id DESC`,
      [user.tenantId, startDate, endDate]
    );
    const total = result.rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
    // Maaş gizliliği (src/lib/salaryPrivacy.ts): personel, maaş kategorisindeki
    // masrafları kişisiz görür; tutar ve toplam aynı.
    return NextResponse.json({ items: canSeeSalaries(user) ? result.rows : result.rows.map(maskExpenseRow), total });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

interface ExpenseInput {
  expense_date: string;
  category: string;
  description?: string | null;
  amount: number | string;
  payment_type?: string | null;
  recurring_expense_id?: number | null;
  kasa_id?: number | null;
}

function validateExpenseInput(e: ExpenseInput, index: number): string | null {
  if (!e.expense_date || !String(e.expense_date).trim()) {
    return `${index + 1}. satır: Tarih zorunludur.`;
  }
  if (!e.category || !String(e.category).trim()) {
    return `${index + 1}. satır: Kategori zorunludur.`;
  }
  const amountValue = Number(e.amount);
  if (!Number.isFinite(amountValue) || amountValue <= 0) {
    return `${index + 1}. satır: Geçersiz tutar.`;
  }
  return null;
}

// Sipariş Oluşturma ekranındaki İşlem Satırları'na benzer şekilde, "Yeni
// Masraf" formu tek seferde birden fazla satır girilmesine izin verir — bu
// yüzden POST tekil bir nesne değil, { items: [...] } dizisi kabul eder ve
// hepsini tek bir transaction'da ekler (biri geçersizse hiçbiri kaydedilmez).
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "expenses.create")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { items } = reqBody;
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "En az bir masraf satırı girilmelidir." }, { status: 400 });
    }
    for (let i = 0; i < items.length; i++) {
      const err = validateExpenseInput(items[i], i);
      if (err) return NextResponse.json({ error: err }, { status: 400 });
    }

    // recurring_expense_id istemciden geliyor — başka bir firmanın şablonuna
    // referans verilmesin diye (var/yok değil, gerçekten BU firmaya mı ait)
    // doğrulanır.
    const recurringIds = Array.from(
      new Set((items as ExpenseInput[]).map((e) => e.recurring_expense_id).filter((v): v is number => v != null))
    );
    if (recurringIds.length > 0) {
      const owned = await pool.query(
        "SELECT id FROM recurring_expenses WHERE id = ANY($1) AND tenant_id = $2",
        [recurringIds, user.tenantId]
      );
      if (owned.rows.length !== recurringIds.length) {
        return NextResponse.json({ error: "Geçersiz sabit gider şablonu." }, { status: 400 });
      }
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ids: number[] = [];
      // Birden fazla masraf satırı genelde aynı ödeme tipini (+ Nakit'te aynı
      // kasa_id'yi) paylaşır — Siparişler'deki aynı istek-başına-cache'li
      // resolver (bkz. src/lib/kasalar.ts: createKasaResolver).
      const resolveKasa = createKasaResolver(client, user.tenantId!);
      for (const e of items as ExpenseInput[]) {
        const paymentType = e.payment_type ? String(e.payment_type).trim() : null;
        const kasaId = await resolveKasa(paymentType, e.kasa_id);
        const result = await client.query(
          `INSERT INTO expenses (tenant_id, expense_date, category, description, amount, payment_type, recurring_expense_id, kasa_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id`,
          [
            user.tenantId,
            e.expense_date,
            String(e.category).trim(),
            e.description ? String(e.description).trim() : null,
            Number(e.amount),
            paymentType,
            e.recurring_expense_id || null,
            kasaId,
          ]
        );
        ids.push(result.rows[0].id);
      }
      await client.query("COMMIT");
      // Çift sayım uyarısı (bkz. docs/calisanlar-tasarim.md §3.1): firmada aktif
      // çalışan varken maaş kategorisiyle masraf girildiyse kayıt yapılır ama
      // ekran "maaşı Çalışanlar'dan girin" uyarısı gösterir.
      const salaryCategories = Array.from(new Set((items as ExpenseInput[]).map((e) => String(e.category).trim()).filter(isSalaryExpenseCategory)));
      let salaryWarning: string[] | undefined;
      if (salaryCategories.length > 0) {
        const active = await pool.query("SELECT 1 FROM employees WHERE tenant_id = $1 AND archived_at IS NULL LIMIT 1", [user.tenantId]);
        if (active.rowCount) salaryWarning = salaryCategories;
      }
      return NextResponse.json({ ids, salary_warning: salaryWarning }, { status: 201 });
    } catch (err) {
      await client.query("ROLLBACK");
      if (err instanceof InvalidKasaError) return NextResponse.json({ error: err.message }, { status: 400 });
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
