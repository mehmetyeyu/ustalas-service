import pool from "./db";
import { collectPaymentReminders } from "./paymentReminders";
import { notifyMany, purgeOldNotifications, type NotificationInput } from "./notifications";
import { buildAppointmentDigest, istanbulDayRangeUtc } from "./notificationKinds";

// Sabah bildirimleri (GET /api/cron/morning-notifications, günde bir kez —
// Hobby yalnızca günlük cron'a izin verir, "randevudan 1 saat önce" gibi
// hatırlatmalar bu yüzden yok). Tek çalışmada:
//   1) ödeme sözü + tedarikçi vadesi (src/lib/paymentReminders.ts),
//   2) randevu özeti: bugün randevusu olan her firmaya tek bildirim
//      ("Bugün 5 randevu var — ilki 09:30, …") — tüm firmalar TEK sorgu,
//   3) hepsi tek notifyMany ile kaydedilir (🔔) ve yetkili abonelere push,
//   4) saklama süresini aşan bildirimler tek DELETE ile silinir.

export interface MorningRunResult {
  today: string;
  cleared: number;
  promiseTenants: number;
  promises: number;
  supplierTenants: number;
  digestTenants: number;
  inserted: number;
  pushes: number;
  purged: number;
}

// Reddedilen/iptal edilen ve (sabah henüz olmayacak ama) gelmedi işaretlenen
// randevular sayılmaz; bekleyenler sayılır ve ayrıca belirtilir.
const DIGEST_EXCLUDED_STATUSES = ["REDDEDILDI", "IPTAL", "GELMEDI"];

export async function collectAppointmentDigests(today: string): Promise<NotificationInput[]> {
  const { start, end } = istanbulDayRangeUtc(today);
  const rows = (await pool.query<{
    tenant_id: number; total: number; pending: number; first_at: Date; first_name: string | null; first_plate: string | null;
  }>(
    `SELECT a.tenant_id,
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE a.status = 'BEKLEMEDE')::int AS pending,
            MIN(a.requested_at) AS first_at,
            (ARRAY_AGG(a.customer_name ORDER BY a.requested_at, a.id))[1] AS first_name,
            (ARRAY_AGG(a.plate ORDER BY a.requested_at, a.id))[1] AS first_plate
       FROM appointments a
      WHERE a.requested_at >= $1 AND a.requested_at < $2
        AND a.status <> ALL($3::text[])
      GROUP BY a.tenant_id`,
    [start, end, DIGEST_EXCLUDED_STATUSES]
  )).rows;
  const out: NotificationInput[] = [];
  for (const r of rows) {
    const d = buildAppointmentDigest({
      day: today, total: r.total, pending: r.pending, firstAt: r.first_at, firstName: r.first_name, firstPlate: r.first_plate,
    });
    if (d) out.push({ tenantId: r.tenant_id, kind: "appointment_digest", ...d, dedupeKey: `appointment_digest:${today}` });
  }
  return out;
}

export async function runMorningNotifications(today: string): Promise<MorningRunResult> {
  // Biri hata verirse diğerleri yine gitsin.
  const [reminders, digests] = await Promise.all([
    collectPaymentReminders(today).catch((err) => {
      console.error("sabah bildirimleri: ödeme hatırlatması hatası", err);
      return null;
    }),
    collectAppointmentDigests(today).catch((err) => {
      console.error("sabah bildirimleri: randevu özeti hatası", err);
      return [] as NotificationInput[];
    }),
  ]);
  const { inserted, pushes } = await notifyMany([...(reminders?.notifications ?? []), ...digests]);
  let purged = 0;
  try {
    purged = await purgeOldNotifications();
  } catch (err) {
    console.error("sabah bildirimleri: eski bildirim temizliği hatası", err);
  }
  return {
    today,
    cleared: reminders?.cleared ?? 0,
    promiseTenants: reminders?.promiseTenants ?? 0,
    promises: reminders?.promises ?? 0,
    supplierTenants: reminders?.supplierTenants ?? 0,
    digestTenants: digests.length,
    inserted,
    pushes,
    purged,
  };
}
