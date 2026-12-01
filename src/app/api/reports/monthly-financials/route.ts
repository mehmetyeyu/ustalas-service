import { NextRequest, NextResponse } from "next/server";
import { personnelExpenseKindsSql } from "@/lib/employeesServer";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { invalidBody, readJson } from "@/lib/apiBody";

// Aylık Gelir-Gider-Kar/Zarar Raporu — bkz. database/schema.sql'deki
// monthly_financials yorumu. Bir ay için kayıt varsa (admin daha önce
// "Kaydet"e basmış) o satır olduğu gibi döner; yoksa sistemdeki ham veriden
// bir ÖNERİ hesaplanıp isSaved:false ile döner, hiçbir şey yazılmaz.
//
// Formül (müşteri isteğiyle netleştirildi): Gelir = Ciro - Maliyet (COGS
// düşülmüş net gelir), Gider = Masraf. Kâr/Zarar = Gelir - Gider, yani
// açılımıyla Ciro - Maliyet - Masraf — Raporlar sayfasındaki "Dönemsel"
// widget'ındaki Kâr ile aynı sonucu verir, sadece Maliyet burada Gider'de
// değil Gelir'in içinde gösterilir.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "reports.view")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  const { searchParams } = new URL(request.url);
  const year = parseInt(searchParams.get("year") || String(new Date().getFullYear()));
  if (!Number.isFinite(year) || year < 2000 || year > 2100) {
    return NextResponse.json({ error: "Geçersiz yıl." }, { status: 400 });
  }

  // Türkiye sabit UTC+3 (bkz. /api/reports'taki aynı not) — yılın tamamı tek
  // sargable aralıkla filtrelenir, ay kırılımı sadece bu önceden filtrelenmiş
  // alt kümede hesaplanır (performans sorunu yaratmaz).
  const yearStart = new Date(Date.UTC(year, 0, 1, -3, 0, 0));
  const yearEnd = new Date(Date.UTC(year + 1, 0, 1, -3, 0, 0));

  try {
    const [savedResult, ciroResult, maliyetResult, masrafResult] = await Promise.all([
      pool.query<{ month: number; income: string; expense: string; ciro: string | null; maliyet: string | null }>(
        "SELECT month, income, expense, ciro, maliyet FROM monthly_financials WHERE tenant_id = $1 AND year = $2",
        [user.tenantId, year]
      ),
      pool.query<{ month: number; ciro: number }>(
        `SELECT EXTRACT(MONTH FROM (created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Istanbul'))::int AS month,
                SUM(COALESCE(paid_amount, total_amount))::float AS ciro
         FROM orders WHERE tenant_id = $1 AND created_at >= $2 AND created_at < $3
         GROUP BY 1`,
        [user.tenantId, yearStart, yearEnd]
      ),
      pool.query<{ month: number; maliyet: number }>(
        `SELECT EXTRACT(MONTH FROM (o.created_at AT TIME ZONE 'UTC' AT TIME ZONE 'Europe/Istanbul'))::int AS month,
                SUM(COALESCE(os.cost_price, 0))::float AS maliyet
         FROM order_services os JOIN orders o ON os.order_id = o.id
         WHERE o.tenant_id = $1 AND o.created_at >= $2 AND o.created_at < $3
         GROUP BY 1`,
        [user.tenantId, yearStart, yearEnd]
      ),
      // Masraf + Çalışanlar'daki personel gideri — Raporlar sayfasıyla aynı
      // kural (personnelExpenseKindsSql), iki rapor aynı ayı farklı göstermesin.
      pool.query<{ month: number; masraf: number }>(
        `SELECT month, SUM(amount)::float AS masraf FROM (
           SELECT EXTRACT(MONTH FROM expense_date)::int AS month, amount
           FROM expenses WHERE tenant_id = $1 AND expense_date >= $2::date AND expense_date < $3::date
           UNION ALL
           SELECT EXTRACT(MONTH FROM entry_date)::int, amount
           FROM employee_entries WHERE tenant_id = $1 AND entry_date >= $2::date AND entry_date < $3::date
             AND kind = ANY(${personnelExpenseKindsSql("$1")})
         ) x
         GROUP BY 1`,
        [user.tenantId, `${year}-01-01`, `${year + 1}-01-01`]
      ),
    ]);

    const savedByMonth = new Map(savedResult.rows.map((r) => [r.month, r]));
    const ciroByMonth = new Map(ciroResult.rows.map((r) => [r.month, r.ciro]));
    const maliyetByMonth = new Map(maliyetResult.rows.map((r) => [r.month, r.maliyet]));
    const masrafByMonth = new Map(masrafResult.rows.map((r) => [r.month, r.masraf]));

    // Para tutarları SUM(...)::float (SQL) ve JS çıkarmasından geçtiği için
    // ikili kayan nokta hatası birikebilir (ör. 242.17 yerine
    // 242.17000000000007) — eskiden bu sadece ekranda toLocaleString ile
    // gizleniyordu, inputlar artık yazarken de canlı biçimlendiği için
    // (bkz. TRNumberInput) ham değerin kendisi 2 ondalığa yuvarlanmalı.
    const round2 = (n: number) => Math.round(n * 100) / 100;

    // Ciro/Maliyet her zaman canlı hesaplanıp döner (kaydedilmiş aylarda
    // bile) — müşteri isteği: Gelir'in nereden geldiğini (Ciro - Maliyet)
    // ekranda ayrı sütunlarla görmek istiyor. Bunlar monthly_financials'a
    // YAZILMAZ (sadece income/expense dondurulur, bkz. schema.sql) — bu
    // yüzden kaydedilmiş eski bir ayda sistemdeki veri sonradan değişirse
    // Ciro-Maliyet, dondurulmuş Gelir'e tam eşit çıkmayabilir; bu normaldir,
    // admin o ay için Gelir'i elle onaylamış/değiştirmiş olabilir.
    //
    // İstisna: Ciro/Maliyet elle girilmişse (monthly_financials.ciro/maliyet
    // dolu, sistem öncesi aylar — bkz. schema.sql) o değer gösterilir;
    // systemCiro/systemMaliyet her zaman canlı değerdir (istemci elle girilen
    // değeri bununla karşılaştırır).
    const months = Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const systemCiro = round2(ciroByMonth.get(month) ?? 0);
      const systemMaliyet = round2(maliyetByMonth.get(month) ?? 0);
      const saved = savedByMonth.get(month);
      if (saved) {
        const ciro = saved.ciro != null ? round2(Number(saved.ciro)) : systemCiro;
        const maliyet = saved.maliyet != null ? round2(Number(saved.maliyet)) : systemMaliyet;
        const income = round2(Number(saved.income));
        const expense = round2(Number(saved.expense));
        return { month, ciro, maliyet, systemCiro, systemMaliyet, income, expense, kar: round2(income - expense), isSaved: true };
      }
      const income = round2(systemCiro - systemMaliyet);
      const expense = round2(masrafByMonth.get(month) ?? 0);
      return { month, ciro: systemCiro, maliyet: systemMaliyet, systemCiro, systemMaliyet, income, expense, kar: round2(income - expense), isSaved: false };
    });

    const totals = months.reduce(
      (acc, m) => ({ ciro: round2(acc.ciro + m.ciro), maliyet: round2(acc.maliyet + m.maliyet), income: round2(acc.income + m.income), expense: round2(acc.expense + m.expense), kar: round2(acc.kar + m.kar) }),
      { ciro: 0, maliyet: 0, income: 0, expense: 0, kar: 0 }
    );

    return NextResponse.json({ year, months, totals });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// Sadece admin — bkz. sunum/karar notları: bu rakamlar resmi kayıt olduğundan
// yetki genişletilmedi, mevcut admin rolüyle sınırlı (ayrı bir izin yok).
export async function PUT(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { year, month, income, expense, ciro, maliyet } = reqBody;
    const yearNum = Number(year);
    const monthNum = Number(month);
    const incomeNum = Number(income);
    const expenseNum = Number(expense);
    // Ciro/Maliyet isteğe bağlı: boş/null = elle girilmedi, sistemden hesaplanır.
    const ciroNum = ciro == null || ciro === "" ? null : Number(ciro);
    const maliyetNum = maliyet == null || maliyet === "" ? null : Number(maliyet);

    if (!Number.isFinite(yearNum) || yearNum < 2000 || yearNum > 2100) {
      return NextResponse.json({ error: "Geçersiz yıl." }, { status: 400 });
    }
    if (!Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12) {
      return NextResponse.json({ error: "Geçersiz ay." }, { status: 400 });
    }
    if (!Number.isFinite(incomeNum) || incomeNum < 0 || !Number.isFinite(expenseNum) || expenseNum < 0) {
      return NextResponse.json({ error: "Gelir ve Gider 0 veya üzeri bir sayı olmalıdır." }, { status: 400 });
    }
    if ((ciroNum !== null && !(Number.isFinite(ciroNum) && ciroNum >= 0)) || (maliyetNum !== null && !(Number.isFinite(maliyetNum) && maliyetNum >= 0))) {
      return NextResponse.json({ error: "Ciro ve Maliyet 0 veya üzeri bir sayı olmalıdır." }, { status: 400 });
    }

    const result = await pool.query(
      `INSERT INTO monthly_financials (tenant_id, year, month, income, expense, ciro, maliyet, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       ON CONFLICT (tenant_id, year, month)
       DO UPDATE SET income = EXCLUDED.income, expense = EXCLUDED.expense, ciro = EXCLUDED.ciro, maliyet = EXCLUDED.maliyet,
                     updated_by = EXCLUDED.updated_by, updated_at = NOW()
       RETURNING year, month, income, expense`,
      [user.tenantId, yearNum, monthNum, incomeNum, expenseNum, ciroNum, maliyetNum, user.userId]
    );

    const row = result.rows[0];
    return NextResponse.json({
      month: row.month,
      income: incomeNum,
      expense: expenseNum,
      kar: Math.round((incomeNum - expenseNum) * 100) / 100,
      isSaved: true,
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
