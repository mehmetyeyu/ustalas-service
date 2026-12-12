import pool from "./db";
import type { NotificationInput } from "./notifications";
import { isAccountingEnabled } from "./modules";
import { loadSupplierSummaries } from "./purchasesServer";
import {
  buildPromisePush, buildSupplierDuePush, expectedPromiseAmount,
  type DuePromise, type DueSupplier, type PushText,
} from "./paymentPromise";

// Günlük ödeme hatırlatması — sabah bildirimleri cron'unun bir parçası (bkz.
// src/lib/morningNotifications.ts, GET /api/cron/morning-notifications).
// Tüm firmalar için tür başına TEK sorgu — firma başına N+1 yok:
//   1) tarihi gelmiş/geçmiş ve bakiyesi kapanmış sözleri temizle (tek UPDATE),
//   2) bugünkü müşteri sözleri (bakiye > 0) — customers_payment_promise_idx,
//   3) bugün vadesi olan tedarikçi cari satırları (aday) — supplier_ledger_due_date_idx.
// Bildirimleri GÖNDERMEZ, hazırlayıp döner: kayıt (🔔) + push + yetki filtresi
// tek yerde, src/lib/notifications.ts notifyMany.
// Tedarikçi adayları, ödenmiş faturaya hatırlatma gitmesin diye FIFO ile
// doğrulanır (loadSupplierSummaries) — bu yalnızca BUGÜN vadesi olan firmalar
// için, firma başına bir sorgu (tipik gün: birkaç firma).
//
// Vercel cron nadiren iki kez tetikleyebilir; bildirimlerin dedupeKey'i
// (tür + gün) ikinci çalışmada aynı bildirimi yeniden yazdırmaz/göndermez.

export interface ReminderCollectResult {
  cleared: number;
  promiseTenants: number;
  promises: number;
  supplierTenants: number;
  notifications: NotificationInput[];
}

export async function collectPaymentReminders(today: string): Promise<ReminderCollectResult> {
  // 1) Tarihi gelmiş ve borcu kapanmış sözler "yerine geldi": temizlenir ki
  // müşteri sonradan yeniden borçlanınca eski söz "gecikmiş" diye geri
  // dönmesin. Gelecek tarihli sözlere dokunulmaz (borç henüz cariye
  // yazılmamış olabilir; zaten bakiye 0'ken hiçbir yerde sayılmaz).
  const cleared = await pool.query(
    `UPDATE customers c
        SET payment_promise_date = NULL, payment_promise_amount = NULL,
            payment_promise_note = NULL, payment_promise_set_at = NULL
      WHERE c.payment_promise_date IS NOT NULL AND c.payment_promise_date <= $1
        AND COALESCE((SELECT SUM(e.amount * e.direction) FROM customer_ledger_entries e
                       WHERE e.tenant_id = c.tenant_id AND e.customer_id = c.id), 0) <= 0.005`,
    [today]
  );

  // 2) Bugünkü sözler (tüm firmalar).
  const promiseRows = (await pool.query<{ tenant_id: number; name: string; promise_amount: number | null; balance: number }>(
    `SELECT c.tenant_id, c.name, c.payment_promise_amount::float AS promise_amount, b.balance
       FROM customers c
       CROSS JOIN LATERAL (
         SELECT COALESCE(SUM(e.amount * e.direction), 0)::float AS balance
           FROM customer_ledger_entries e WHERE e.tenant_id = c.tenant_id AND e.customer_id = c.id
       ) b
      WHERE c.payment_promise_date = $1 AND b.balance > 0.005
      ORDER BY c.tenant_id, c.name`,
    [today]
  )).rows;
  const promisesByTenant = new Map<number, DuePromise[]>();
  for (const r of promiseRows) {
    const list = promisesByTenant.get(r.tenant_id) ?? [];
    list.push({ customerName: r.name, expected: expectedPromiseAmount(r.promise_amount, r.balance) });
    promisesByTenant.set(r.tenant_id, list);
  }

  // 3) Bugün vadesi olan tedarikçi borçları (aday), sonra FIFO doğrulaması.
  const candidateRows = (await pool.query<{ tenant_id: number; supplier_id: number; name: string }>(
    `SELECT e.tenant_id, e.supplier_id, s.name
       FROM supplier_ledger_entries e
       JOIN suppliers s ON s.id = e.supplier_id AND s.tenant_id = e.tenant_id
      WHERE e.due_date = $1 AND e.direction = 1
      GROUP BY e.tenant_id, e.supplier_id, s.name`,
    [today]
  )).rows;
  const candidates = new Map<number, Map<number, string>>();
  for (const r of candidateRows) {
    if (!isAccountingEnabled(r.tenant_id)) continue;
    const m = candidates.get(r.tenant_id) ?? new Map<number, string>();
    m.set(r.supplier_id, r.name);
    candidates.set(r.tenant_id, m);
  }
  const supplierPush = new Map<number, PushText>();
  for (const [tenantId, names] of candidates) {
    try {
      const summaries = await loadSupplierSummaries(tenantId, [...names.keys()], today, today);
      const due: DueSupplier[] = [];
      let overdue = 0;
      for (const [supplierId, supplierName] of names) {
        const s = summaries.get(supplierId);
        if (!s || s.due_soon <= 0.005) continue;
        due.push({ supplierName, dueToday: s.due_soon });
        overdue += s.overdue;
      }
      due.sort((a, b) => a.supplierName.localeCompare(b.supplierName, "tr-TR"));
      const push = buildSupplierDuePush(due, overdue);
      if (push) supplierPush.set(tenantId, push);
    } catch (err) {
      // Bir firmanın hatası diğerlerinin bildirimini engellemesin.
      console.error("ödeme hatırlatması: tedarikçi özeti hatası", { tenantId, err });
    }
  }

  const promisePush = new Map<number, PushText>();
  for (const [tenantId, items] of promisesByTenant) {
    const push = buildPromisePush(items);
    if (push) promisePush.set(tenantId, push);
  }

  const notifications: NotificationInput[] = [
    ...[...promisePush].map(([tenantId, p]) => ({ tenantId, kind: "payment_promise" as const, ...p, dedupeKey: `payment_promise:${today}` })),
    ...[...supplierPush].map(([tenantId, p]) => ({ tenantId, kind: "supplier_due" as const, ...p, dedupeKey: `supplier_due:${today}` })),
  ];

  return {
    cleared: cleared.rowCount ?? 0,
    promiseTenants: promisePush.size,
    promises: promiseRows.length,
    supplierTenants: supplierPush.size,
    notifications,
  };
}
