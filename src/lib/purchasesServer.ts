import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAppSettings } from "@/lib/settings";
import { flatPaymentOptions } from "@/lib/paymentTypes";
import { hasPermission, type PermissionUser } from "@/lib/permissions";
import { isAccountingEnabled } from "@/lib/modules";
import { resolveKasaId } from "@/lib/kasalar";
import type { FifoRow } from "@/lib/ledgerFifo";
import {
  addDays, mailOrderPaymentType, stockUnitCost, supplierPaymentOptions,
  type BillInput,
} from "@/lib/purchases";
import { MAIL_ORDER_SUFFIX } from "@/lib/paymentTypes";

interface QueryClient {
  query<T = unknown>(text: string, params?: unknown[]): Promise<{ rows: T[]; rowCount?: number | null }>;
}

type GuardUser = (PermissionUser & { tenantId?: number | null }) | null;

// Ön muhasebe uçlarının ortak kapısı: oturum, modül anahtarı, izin.
export function accountingGuard(user: GuardUser, permission: string): NextResponse | null {
  if (!user || !user.tenantId) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!isAccountingEnabled(user.tenantId)) return NextResponse.json({ error: "Ön muhasebe bu firmada açık değil." }, { status: 403 });
  if (!hasPermission(user, permission)) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  return null;
}

export async function supplierPaymentOptionsFor(tenantId: number): Promise<string[]> {
  const { payment_types } = await getAppSettings(tenantId);
  return supplierPaymentOptions(flatPaymentOptions(payment_types));
}

// --- Tedarikçi carisi --------------------------------------------------------

export type SupplierLedgerKind = "FATURA" | "ODEME" | "ACILIS" | "MAIL_ORDER";

export interface SupplierLedgerRow extends FifoRow {
  key: string; // "e-12" kayıt, "op-5"/"os-7"/"cle-3" Mail Order tahsilatı
  supplier_id: number;
  kind: SupplierLedgerKind;
  description: string | null;
  payment_type: string | null;
  kasa_name: string | null;
  purchase_bill_id: number | null;
  invoice_no: string | null;
  order_id: number | null;
  deletable: boolean; // ODEME / ACILIS elle silinebilir
}

// Tedarikçinin carisi: kendi kayıtları + o tedarikçinin sanal POS'undan
// ("<Tedarikçi> Mail Order") alınan sipariş ve cari tahsilatları — müşterinin
// kartından çekilen para distribütöre gider, borcumuzu düşürür. Mail Order
// tahsilatı yalnızca tedarikçinin cari BAŞLANGICINDAN (ilk kaydının tarihi:
// açılış bakiyesi ya da ilk fatura) itibaren sayılır; yoksa yıllar öncesinin
// Mail Order'ları ilk faturada devasa bir avans gibi görünürdü. Eşleşme ada
// göredir (ödeme tipi metni) — tedarikçi yeniden adlandırılırsa eski adla
// alınmış tahsilatlar eşleşmez.
// Ortak SQL: tedarikçinin kendi kayıtları (e) + Mail Order tahsilatları (mo).
// aggregate=true: Mail Order tahsilatları tedarikçi+gün bazında toplanır —
// bakiye/vade özeti için yeterli (FIFO'da ödemeler hep en eski borçtan düştüğü
// için gün içi sıra sonucu değiştirmez) ve yıllık binlerce sipariş satırı
// yerine günde bir satır taşınır (performans regresyonu, 2026-12-01: 30.000
// siparişlik firmada 50 tedarikçinin listesi 14.550 satır taşıyordu).
function ledgerSql(aggregate: boolean): string {
  const moRows = aggregate
    ? `SELECT 'mo-' || supplier_id || '-' || d AS key, supplier_id, 'MAIL_ORDER' AS kind, -1 AS direction, SUM(amount)::float AS amount,
              d::text AS entry_date, NULL::text AS due_date, COUNT(*) || ' Mail Order tahsilatı' AS description, MIN(payment_type) AS payment_type,
              NULL::text AS kasa_name, NULL::int AS purchase_bill_id, NULL::text AS invoice_no, NULL::int AS order_id, false AS deletable,
              MAX(ts) AS sort_ts, 1 AS src, MIN(src_id) AS src_id
       FROM mo GROUP BY supplier_id, d`
    : `SELECT key, supplier_id, 'MAIL_ORDER', -1, amount, d::text, NULL, description, payment_type, NULL, NULL, NULL, order_id, false, ts, src, src_id FROM mo`;
  return `WITH s AS (
       SELECT id, name || '${MAIL_ORDER_SUFFIX}' AS mo FROM suppliers WHERE tenant_id = $1 AND id = ANY($2::int[])
     ), start AS (
       SELECT supplier_id, MIN(entry_date) AS d FROM supplier_ledger_entries
       WHERE tenant_id = $1 AND supplier_id = ANY($2::int[]) GROUP BY supplier_id
     ), mo AS (
       SELECT 'op-' || op.id AS key, s.id AS supplier_id, op.amount::float AS amount, op.created_at::date AS d, op.created_at AS ts,
              1 AS src, op.id AS src_id, 'Sipariş #' || o.id || COALESCE(' · ' || o.customer_name, '') AS description, op.payment_type, o.id AS order_id
       FROM order_payments op
       JOIN orders o ON o.id = op.order_id
       JOIN s ON op.payment_type = s.mo
       JOIN start ON start.supplier_id = s.id AND op.created_at::date >= start.d
       WHERE o.tenant_id = $1
       UNION ALL
       SELECT 'os-' || os.id, s.id, os.unit_price::float, o.created_at::date, o.created_at, 2, os.id,
              'Sipariş #' || o.id || COALESCE(' · ' || o.customer_name, ''), os.payment_type, o.id
       FROM order_services os
       JOIN orders o ON o.id = os.order_id
       JOIN s ON os.payment_type = s.mo
       JOIN start ON start.supplier_id = s.id AND o.created_at::date >= start.d
       WHERE os.tenant_id = $1
         AND NOT EXISTS (SELECT 1 FROM order_payments op2 WHERE op2.order_id = o.id)
       UNION ALL
       SELECT 'cle-' || cle.id, s.id, cle.amount::float, cle.entry_date, cle.created_at::timestamp, 3, cle.id,
              COALESCE(c.name || ' cari tahsilatı', 'Cari tahsilatı'), cle.payment_type, NULL::int
       FROM customer_ledger_entries cle
       JOIN customers c ON c.id = cle.customer_id AND c.tenant_id = cle.tenant_id
       JOIN s ON cle.payment_type = s.mo
       JOIN start ON start.supplier_id = s.id AND cle.entry_date >= start.d
       WHERE cle.tenant_id = $1 AND cle.entry_type = 'MANUEL' AND cle.direction = -1
     ), led AS (
       SELECT 'e-' || e.id AS key, e.supplier_id, e.kind, e.direction::int AS direction, e.amount::float AS amount,
              e.entry_date::text AS entry_date, e.due_date::text AS due_date, e.description, e.payment_type,
              k.name AS kasa_name, e.purchase_bill_id, pb.invoice_no, NULL::int AS order_id,
              (e.kind <> 'FATURA' AND (e.kind <> 'ODEME' OR e.purchase_bill_id IS NULL)) AS deletable,
              e.created_at::timestamp AS sort_ts, 0 AS src, e.id AS src_id
       FROM supplier_ledger_entries e
       LEFT JOIN kasalar k ON k.id = e.kasa_id AND k.tenant_id = e.tenant_id
       LEFT JOIN purchase_bills pb ON pb.id = e.purchase_bill_id AND pb.tenant_id = e.tenant_id
       WHERE e.tenant_id = $1 AND e.supplier_id = ANY($2::int[])
       UNION ALL
       ${moRows}
     )`;
}

type RawLedgerRow = Omit<SupplierLedgerRow, "id"> & { sort_ts: string; src: number; src_id: number };

// Cari özeti ve açık kalemler, tamamen SQL'de (taşınan satır: tedarikçi başına
// bir özet ya da yalnızca açık kalemler). FIFO'nun son durumu ödemelerin
// zamanından bağımsızdır: tüm ödemeler en eski borçtan düşer; yalnızca faturaya
// bağlı ödeme ("şimdi ödendi") önce kendi faturasını kapatır, fazlası havuza
// gider. Bu yüzden: borcun etkin tutarı = tutar − kendi hedefli ödemesi; havuz =
// hedefsiz ödemeler + hedefli fazlalar; borçlar sırayla havuzdan karşılanır.
// Çalışan defterindeki akışlı FIFO (summarizeFifo) ile aynı sonucu verir —
// regresyonda 50 tedarikçilik yük verisiyle karşılaştırıldı (2026-12-01).
// Önceden satırlar JS'e taşınıyordu: 30.000 siparişlik firmada liste 14.550 satır.
function remainingCte(): string {
  return `${ledgerSql(true)},
     tgt AS (
       SELECT purchase_bill_id, SUM(amount) AS amt FROM led
       WHERE direction = -1 AND kind = 'ODEME' AND purchase_bill_id IS NOT NULL GROUP BY purchase_bill_id
     ), eff AS (
       SELECT d.supplier_id, d.key, d.kind, d.purchase_bill_id, d.invoice_no, d.description, d.amount,
              d.due_date, d.entry_date, d.sort_ts, d.src, d.src_id,
              GREATEST(d.amount - COALESCE(t.amt, 0), 0) AS e, GREATEST(COALESCE(t.amt, 0) - d.amount, 0) AS excess
       FROM led d LEFT JOIN tgt t ON d.kind = 'FATURA' AND t.purchase_bill_id = d.purchase_bill_id
       WHERE d.direction = 1
     ), tot AS (
       SELECT supplier_id, SUM(direction * amount) AS bal FROM led GROUP BY supplier_id
     ), hav AS (
       SELECT t.supplier_id,
              COALESCE((SELECT SUM(amount) FROM led l WHERE l.supplier_id = t.supplier_id AND l.direction = -1
                         AND NOT (l.kind = 'ODEME' AND l.purchase_bill_id IS NOT NULL)), 0)
              + COALESCE((SELECT SUM(excess) FROM eff x WHERE x.supplier_id = t.supplier_id), 0) AS u,
              COALESCE((SELECT SUM(e) FROM eff x WHERE x.supplier_id = t.supplier_id), 0) AS se
       FROM tot t
     ), rem AS (
       SELECT c.*, LEAST(c.e, GREATEST(c.cum - h.u, 0)) AS r
       FROM (SELECT eff.*, SUM(e) OVER (PARTITION BY supplier_id ORDER BY entry_date, sort_ts, src, src_id) AS cum FROM eff) c
       JOIN hav h ON h.supplier_id = c.supplier_id
     )`;
}

export interface SupplierListSummary {
  supplier_id: number; balance: number; overdue: number; payable: number; advance: number;
  open_items: number; next_due: string | null; due_soon: number;
}

// Tedarikçi başına özet (liste, kart). soonUntil: "yakında vadesi gelen" sınırı.
export async function loadSupplierSummaries(
  tenantId: number, supplierIds: number[], today: string, soonUntil: string = today
): Promise<Map<number, SupplierListSummary>> {
  if (supplierIds.length === 0) return new Map();
  const { rows } = await pool.query<SupplierListSummary>(
    `${remainingCte()}
     SELECT t.supplier_id,
            ROUND(t.bal::numeric, 2)::float AS balance,
            ROUND(COALESCE(SUM(r.r) FILTER (WHERE r.r > 0.005 AND r.due_date < $3), 0)::numeric, 2)::float AS overdue,
            ROUND(COALESCE(SUM(r.r) FILTER (WHERE r.r > 0.005 AND (r.due_date IS NULL OR r.due_date >= $3)), 0)::numeric, 2)::float AS payable,
            ROUND(GREATEST(h.u - h.se, 0)::numeric, 2)::float AS advance,
            COUNT(r.r) FILTER (WHERE r.r > 0.005)::int AS open_items,
            MIN(r.due_date) FILTER (WHERE r.r > 0.005) AS next_due,
            ROUND(COALESCE(SUM(r.r) FILTER (WHERE r.r > 0.005 AND r.due_date >= $3 AND r.due_date <= $4), 0)::numeric, 2)::float AS due_soon
     FROM tot t JOIN hav h ON h.supplier_id = t.supplier_id LEFT JOIN rem r ON r.supplier_id = t.supplier_id
     GROUP BY t.supplier_id, t.bal, h.u, h.se`,
    [tenantId, supplierIds, today, soonUntil]
  );
  return new Map(rows.map((r) => [r.supplier_id, r]));
}

export interface SupplierOpenItem {
  key: string; kind: SupplierLedgerKind; purchase_bill_id: number | null; invoice_no: string | null; description: string | null;
  entry_date: string; due_date: string | null; amount: number; remaining: number; overdue: boolean;
}

// Açık kalemler (en eskiden), yalnızca kalanı olanlar.
export async function loadSupplierOpenItems(tenantId: number, supplierId: number, today: string): Promise<SupplierOpenItem[]> {
  const { rows } = await pool.query<SupplierOpenItem>(
    `${remainingCte()}
     SELECT key, kind, purchase_bill_id, invoice_no, description, entry_date, due_date, amount,
            ROUND(r::numeric, 2)::float AS remaining, (due_date IS NOT NULL AND due_date < $3) AS overdue
     FROM rem WHERE r > 0.005 ORDER BY entry_date, sort_ts, src, src_id`,
    [tenantId, [supplierId], today]
  );
  return rows;
}

export const STATEMENT_LIMIT = 300;

// Tedarikçi kartındaki ekstre: tek tek satırlar (Mail Order siparişleri ayrı),
// yürüyen bakiye veritabanında; en yeni STATEMENT_LIMIT satır taşınır.
export async function loadSupplierStatement(tenantId: number, supplierId: number): Promise<{ rows: (SupplierLedgerRow & { balance_after: number })[]; total: number }> {
  const { rows } = await pool.query<RawLedgerRow & { balance_after: number; total: number }>(
    `${ledgerSql(false)}
     SELECT * FROM (
       SELECT led.*, ROUND(SUM(direction * amount) OVER (ORDER BY entry_date, sort_ts, src, src_id)::numeric, 2)::float AS balance_after,
              COUNT(*) OVER ()::int AS total
       FROM led
     ) x ORDER BY entry_date DESC, sort_ts DESC, src DESC, src_id DESC LIMIT ${STATEMENT_LIMIT}`,
    [tenantId, [supplierId]]
  );
  return {
    rows: rows.map((r, i) => ({ ...r, id: i + 1, direction: r.direction === 1 ? 1 : -1 })),
    total: rows[0]?.total ?? 0,
  };
}


export const SUPPLIER_COLUMNS = `id, name, tax_no, tax_office, phone, email, address, iban, contact_name, payment_term_days, note`;

// --- Alış faturası -----------------------------------------------------------

export class BillConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillConflictError";
  }
}

// Tek transaction içinde (çağıran BEGIN/COMMIT yapar): fatura, satırlar,
// stok girişleri, stok dışı satırların masrafı, cari borcu ve isteğe bağlı
// "şimdi ödendi" ödemesi. Döner: fatura id'si ve tedarikçi adı.
export async function createPurchaseBill(
  client: QueryClient, tenantId: number, userId: number, input: BillInput
): Promise<{ id: number; supplierId: number; supplierName: string; dueDate: string }> {
  let supplier: { id: number; name: string; payment_term_days: number | null } | undefined;
  if (input.supplierId) {
    supplier = (await client.query<{ id: number; name: string; payment_term_days: number | null }>(
      "SELECT id, name, payment_term_days FROM suppliers WHERE id = $1 AND tenant_id = $2", [input.supplierId, tenantId]
    )).rows[0];
    if (!supplier) throw new BillConflictError("Tedarikçi bulunamadı.");
  } else {
    supplier = (await client.query<{ id: number; name: string; payment_term_days: number | null }>(
      `INSERT INTO suppliers (tenant_id, name) VALUES ($1, $2)
       ON CONFLICT (tenant_id, name) DO UPDATE SET name = EXCLUDED.name
       RETURNING id, name, payment_term_days`,
      [tenantId, input.supplierName]
    )).rows[0];
  }
  const dueDate = input.dueDate ?? addDays(input.issueDate, supplier.payment_term_days ?? 0);
  const opening = await openingDate(client, tenantId, supplier.id);
  if (opening && input.issueDate < opening) throw new BillConflictError(beforeOpeningError(opening));

  let billId: number;
  try {
    billId = (await client.query<{ id: number }>(
      `INSERT INTO purchase_bills (tenant_id, supplier_id, mode, invoice_no, issue_date, due_date, description,
         net_total, vat_total, gross_total, expense_category, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [tenantId, supplier.id, input.mode, input.invoiceNo, input.issueDate, dueDate, input.description,
        input.netTotal, input.vatTotal, input.grossTotal, input.mode === "hizli" ? input.expenseCategory : null, userId]
    )).rows[0].id;
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      throw new BillConflictError(`${supplier.name} tedarikçisinin ${input.invoiceNo} numaralı faturası zaten girilmiş.`);
    }
    throw err;
  }

  const label = [supplier.name, input.invoiceNo].filter(Boolean).join(" · ");
  const addExpense = async (category: string, description: string, amount: number) =>
    (await client.query<{ id: number }>(
      `INSERT INTO expenses (tenant_id, expense_date, category, description, amount, payment_type, purchase_bill_id)
       VALUES ($1, $2, $3, $4, $5, NULL, $6) RETURNING id`,
      [tenantId, input.issueDate, category, description, amount, billId]
    )).rows[0].id;

  if (input.mode === "hizli") {
    await addExpense(input.expenseCategory!, input.description ? `${input.description} (${label})` : label, input.grossTotal);
  }

  for (const [i, line] of input.lines.entries()) {
    let stockEntryId: number | null = null;
    let expenseId: number | null = null;
    if (line.productId) {
      const p = (await client.query<{ id: number; sale_price: string | null }>(
        "SELECT id, sale_price FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [line.productId, tenantId]
      )).rows[0];
      if (!p) throw new BillConflictError(`${i + 1}. satırdaki ürün bulunamadı.`);
      const cost = stockUnitCost(line.unitPrice, line.vatRate);
      await client.query(
        "UPDATE products SET stock_qty = stock_qty + $1, purchase_price = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $3 AND tenant_id = $4",
        [line.quantity, cost, line.productId, tenantId]
      );
      stockEntryId = (await client.query<{ id: number }>(
        `INSERT INTO product_stock_entries (tenant_id, product_id, entry_date, quantity, purchase_price, sale_price)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [tenantId, line.productId, input.issueDate, line.quantity, cost, p.sale_price]
      )).rows[0].id;
    } else {
      expenseId = await addExpense(line.expenseCategory!, `${line.description} (${label})`, Math.round((line.lineNet + line.lineVat) * 100) / 100);
    }
    await client.query(
      `INSERT INTO purchase_bill_lines (tenant_id, purchase_bill_id, position, description, product_id, quantity, unit_price,
         vat_rate, line_net, line_vat, expense_category, stock_entry_id, expense_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [tenantId, billId, i + 1, line.description, line.productId, line.quantity, line.unitPrice, line.vatRate,
        line.lineNet, line.lineVat, line.expenseCategory, stockEntryId, expenseId]
    );
  }

  await client.query(
    `INSERT INTO supplier_ledger_entries (tenant_id, supplier_id, kind, direction, amount, entry_date, due_date, description, purchase_bill_id, created_by)
     VALUES ($1, $2, 'FATURA', 1, $3, $4, $5, $6, $7, $8)`,
    [tenantId, supplier.id, input.grossTotal, input.issueDate, dueDate, input.invoiceNo ? `Fatura ${input.invoiceNo}` : "Alış faturası", billId, userId]
  );

  if (input.paidNow) {
    const kasaId = await resolveKasaId(client as never, tenantId, input.paidNow.paymentType, input.paidNow.kasaId);
    await assertTryKasa(client, tenantId, kasaId);
    await client.query(
      `INSERT INTO supplier_ledger_entries (tenant_id, supplier_id, kind, direction, amount, entry_date, description, payment_type, kasa_id, purchase_bill_id, created_by)
       VALUES ($1, $2, 'ODEME', -1, $3, $4, $5, $6, $7, $8, $9)`,
      [tenantId, supplier.id, input.grossTotal, input.issueDate, input.invoiceNo ? `Fatura ${input.invoiceNo} ödemesi` : "Fatura ödemesi",
        input.paidNow.paymentType, kasaId, billId, userId]
    );
  }
  return { id: billId, supplierId: supplier.id, supplierName: supplier.name, dueDate };
}

// Cari başlangıcı: açılış bakiyesi o tarihteki durumu özetler; ondan önceye
// fatura/ödeme girilirse aynı borç iki kez sayılırdı (Paraşüt de engeller).
export async function openingDate(client: QueryClient, tenantId: number, supplierId: number): Promise<string | null> {
  const r = await client.query<{ d: string }>(
    "SELECT entry_date::text AS d FROM supplier_ledger_entries WHERE tenant_id = $1 AND supplier_id = $2 AND kind = 'ACILIS'",
    [tenantId, supplierId]
  );
  return r.rows[0]?.d ?? null;
}

export function beforeOpeningError(opening: string): string {
  const [y, m, d] = opening.split("-");
  return `Bu tedarikçinin carisi ${d}.${m}.${y} tarihli açılış bakiyesiyle başlıyor; o tarihten önceye kayıt girilemez.`;
}

// Faz 1 yalnızca TL: döviz kasasına yazılırsa TL tutar o kasanın para
// biriminde sayılırdı.
export async function assertTryKasa(client: QueryClient, tenantId: number, kasaId: number | null): Promise<void> {
  if (kasaId === null) return;
  const k = await client.query<{ currency: string }>("SELECT currency FROM kasalar WHERE id = $1 AND tenant_id = $2", [kasaId, tenantId]);
  if (k.rows[0]?.currency !== "TRY") throw new BillConflictError("Tedarikçi ödemesi yalnızca TL kasaya yazılabilir.");
}

// Faturayı siler (iptal): stok girişleri geri alınır — o partiden satış
// yapılıp stok yetmiyorsa reddedilir; masraf satırları, cari borcu ve faturayla
// birlikte girilen ödeme CASCADE ile gider. Bağımsız ödemeler avans olarak kalır.
export async function deletePurchaseBill(client: QueryClient, tenantId: number, billId: number): Promise<{ supplierName: string; grossTotal: number; invoiceNo: string | null } | null> {
  const bill = (await client.query<{ id: number; gross_total: number; invoice_no: string | null; supplier_name: string }>(
    `SELECT pb.id, pb.gross_total::float AS gross_total, pb.invoice_no, s.name AS supplier_name
     FROM purchase_bills pb JOIN suppliers s ON s.id = pb.supplier_id AND s.tenant_id = pb.tenant_id
     WHERE pb.id = $1 AND pb.tenant_id = $2 FOR UPDATE OF pb`,
    [billId, tenantId]
  )).rows[0];
  if (!bill) return null;
  const stockLines = (await client.query<{ product_id: number; quantity: number; stock_entry_id: number; description: string }>(
    `SELECT product_id, quantity::int AS quantity, stock_entry_id, description FROM purchase_bill_lines
     WHERE purchase_bill_id = $1 AND tenant_id = $2 AND stock_entry_id IS NOT NULL AND product_id IS NOT NULL`,
    [billId, tenantId]
  )).rows;
  for (const l of stockLines) {
    const p = (await client.query<{ stock_qty: number }>(
      "SELECT stock_qty FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [l.product_id, tenantId]
    )).rows[0];
    if (p && p.stock_qty < l.quantity) {
      throw new BillConflictError(`"${l.description}" stoğunda ${p.stock_qty} adet kaldı; bu faturayla gelen ${l.quantity} adet geri alınamıyor (satılmış). Önce stoğu düzeltin.`);
    }
    if (p) {
      await client.query("UPDATE products SET stock_qty = stock_qty - $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND tenant_id = $3", [l.quantity, l.product_id, tenantId]);
    }
    await client.query("DELETE FROM product_stock_entries WHERE id = $1 AND tenant_id = $2", [l.stock_entry_id, tenantId]);
  }
  await client.query("DELETE FROM purchase_bills WHERE id = $1 AND tenant_id = $2", [billId, tenantId]);
  return { supplierName: bill.supplier_name, grossTotal: bill.gross_total, invoiceNo: bill.invoice_no };
}

export { mailOrderPaymentType };
