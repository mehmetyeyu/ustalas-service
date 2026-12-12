import pool from "./db";
import { isPushConfigured, sendToSubscriptions, type PushSubscriptionRow } from "./push";
import {
  planNotificationPushes, visibleNotificationKinds,
  notificationHref, type NotificationItem, type NotificationKind, type PlannedNotification,
} from "./notificationKinds";
import type { PermissionUser } from "./permissions";

// Panel içi bildirimler (🔔) + Web Push — TEK giriş noktası. Firmaya giden
// her bildirim (yeni randevu, sabah özeti, ödeme sözü, tedarikçi vadesi,
// destek cevabı) buradan geçer: önce `notifications` tablosuna yazılır (zilde
// görünür, push kapalı/reddedilmiş olsa bile kaçmaz), sonra türü görebilen
// abonelere push gider. Kimin göreceği kuralı src/lib/notificationKinds.ts.
// Süper Admin'e giden push'lar (yeni destek talebi) firmaya ait olmadığından
// buraya girmez — src/lib/push.ts notifySuperAdmins.
//
// Hiçbir zaman throw etmez: bildirim bir yan etkidir, randevu/cevap kaydının
// başarısı buna bağlı olmamalı.

export interface NotificationInput extends PlannedNotification {
  // Aynı firmada aynı anahtarla ikinci kez yazılmaz (ve push'u gitmez) — cron
  // nadiren iki kez tetiklenirse sabah bildirimi tekrarlanmasın diye.
  dedupeKey?: string | null;
}

export const NOTIFICATION_RETENTION_DAYS = 30;
export const NOTIFICATION_LIST_LIMIT = 30;
// Rozet "99+" gösterir; daha fazlasını saymaya gerek yok.
const UNREAD_CAP = 100;

export async function notify(input: NotificationInput): Promise<void> {
  await notifyMany([input]);
}

// Birden çok firma/bildirim tek INSERT + tek abone sorgusuyla (sabah cron'u).
export async function notifyMany(items: NotificationInput[]): Promise<{ inserted: number; pushes: number }> {
  if (items.length === 0) return { inserted: 0, pushes: 0 };
  let inserted: PlannedNotification[] = [];
  try {
    const res = await pool.query<{ tenant_id: number; kind: NotificationKind; title: string; body: string; url: string }>(
      `INSERT INTO notifications (tenant_id, kind, title, body, url, dedupe_key)
       SELECT * FROM unnest($1::int[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[])
       ON CONFLICT (tenant_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
       RETURNING tenant_id, kind, title, body, url`,
      [
        items.map((i) => i.tenantId),
        items.map((i) => i.kind),
        items.map((i) => i.title.slice(0, 200)),
        items.map((i) => i.body.slice(0, 500)),
        items.map((i) => i.url.slice(0, 300)),
        items.map((i) => i.dedupeKey ?? null),
      ]
    );
    inserted = res.rows.map((r) => ({ tenantId: r.tenant_id, kind: r.kind, title: r.title, body: r.body, url: r.url }));
  } catch (err) {
    // Tablo yazılamasa bile push denensin (eski davranış korunur).
    console.error("bildirim kaydı hatası:", err);
    inserted = items.filter((i) => !i.dedupeKey);
  }
  if (inserted.length === 0 || !isPushConfigured()) return { inserted: inserted.length, pushes: 0 };

  try {
    // Gönderim anında yetki kontrolü: izni alınan/pasifleştirilen kullanıcı
    // ayrı bir temizlik gerekmeden kendiliğinden düşer.
    const tenantIds = [...new Set(inserted.map((n) => n.tenantId))];
    const subs = (await pool.query<PushSubscriptionRow & { tenant_id: number; role: string; permissions: string[] | null }>(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth, ps.tenant_id, u.role, u.permissions
         FROM push_subscriptions ps
         JOIN users u ON u.id = ps.user_id AND u.tenant_id = ps.tenant_id
        WHERE ps.tenant_id = ANY($1::int[]) AND u.is_active = true`,
      [tenantIds]
    )).rows;
    const plan = planNotificationPushes(
      inserted,
      subs.map((s) => ({
        tenantId: s.tenant_id,
        user: { role: s.role, permissions: s.permissions },
        sub: { id: s.id, endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth },
      }))
    );
    // Küçük gruplar halinde — yüzlerce eşzamanlı HTTPS isteği açılmasın.
    const CHUNK = 25;
    for (let i = 0; i < plan.length; i += CHUNK) {
      await Promise.all(plan.slice(i, i + CHUNK).map(({ sub, payload }) => sendToSubscriptions([sub], payload)));
    }
    return { inserted: inserted.length, pushes: plan.length };
  } catch (err) {
    console.error("bildirim push hatası:", err);
    return { inserted: inserted.length, pushes: 0 };
  }
}

// --- Okuma (GET /api/notifications, /api/notifications/unread-count) ---------
// Okundu durumu: kullanıcının `notifications_seen_at` filigranı ("Tümünü
// okundu işaretle") + tek tek tıklananlar için notification_reads. Okunmamış
// = filigrandan yeni VE tek tek okunmamış. Tümü firma + görünür türler +
// saklama süresi içinde, (tenant_id, created_at DESC) indeksinden.

export interface ReaderUser extends PermissionUser { userId: number; tenantId: number }

// Hiç "Tümünü okundu" dememiş kullanıcıda filigran hesabın açılış anı:
// sonradan eklenen personel, kendinden önceki 30 günlük bildirimleri
// "okunmamış" görmesin (liste yine gösterir, rozet saymaz).
const UNREAD_SQL = `n.created_at > COALESCE(u.notifications_seen_at, u.created_at::timestamptz, '-infinity'::timestamptz)
  AND NOT EXISTS (SELECT 1 FROM notification_reads r WHERE r.user_id = u.id AND r.notification_id = n.id)`;

export async function countUnreadNotifications(user: ReaderUser): Promise<number> {
  const kinds = visibleNotificationKinds(user);
  if (kinds.length === 0) return 0;
  const res = await pool.query<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM (
       SELECT 1 FROM notifications n JOIN users u ON u.id = $2
        WHERE n.tenant_id = $1 AND n.kind = ANY($3::text[])
          AND n.created_at > NOW() - make_interval(days => $4)
          AND ${UNREAD_SQL}
        LIMIT ${UNREAD_CAP}
     ) x`,
    [user.tenantId, user.userId, kinds, NOTIFICATION_RETENTION_DAYS]
  );
  return res.rows[0]?.count ?? 0;
}

// Son N bildirim; `before` (id) ile daha eskiler (sayfalama, mobil istemci için).
export async function listNotifications(user: ReaderUser, opts: { limit?: number; before?: number | null } = {}): Promise<NotificationItem[]> {
  const kinds = visibleNotificationKinds(user);
  if (kinds.length === 0) return [];
  const limit = Math.min(Math.max(opts.limit ?? NOTIFICATION_LIST_LIMIT, 1), 100);
  const res = await pool.query<{ id: number; kind: NotificationKind; title: string; body: string; url: string; created_at: Date; unread: boolean }>(
    `SELECT n.id, n.kind, n.title, n.body, n.url, n.created_at, (${UNREAD_SQL}) AS unread
       FROM notifications n JOIN users u ON u.id = $2
      WHERE n.tenant_id = $1 AND n.kind = ANY($3::text[])
        AND n.created_at > NOW() - make_interval(days => $4)
        AND ($5::bigint IS NULL OR n.id < $5)
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT $6`,
    [user.tenantId, user.userId, kinds, NOTIFICATION_RETENTION_DAYS, opts.before ?? null, limit]
  );
  return res.rows.map((r) => ({
    id: Number(r.id),
    kind: r.kind,
    title: r.title,
    body: r.body,
    url: notificationHref(user, r.kind, r.url),
    created_at: r.created_at.toISOString(),
    read: !r.unread,
  }));
}

// all: filigranı şimdiye çeker (tek tek okunanlar artık gereksiz, silinir).
// ids: yalnızca kendi firmasının, görebildiği türdeki bildirimleri işaretler.
export async function markNotificationsRead(user: ReaderUser, opts: { all?: boolean; ids?: number[] }): Promise<void> {
  if (opts.all) {
    await pool.query("UPDATE users SET notifications_seen_at = NOW() WHERE id = $1 AND tenant_id = $2", [user.userId, user.tenantId]);
    await pool.query("DELETE FROM notification_reads WHERE user_id = $1", [user.userId]);
    return;
  }
  const ids = (opts.ids ?? []).filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
  if (ids.length === 0) return;
  await pool.query(
    `INSERT INTO notification_reads (user_id, notification_id)
     SELECT $1, n.id FROM notifications n
      WHERE n.id = ANY($2::bigint[]) AND n.tenant_id = $3 AND n.kind = ANY($4::text[])
     ON CONFLICT DO NOTHING`,
    [user.userId, ids, user.tenantId, visibleNotificationKinds(user)]
  );
}

// Sabah cron'unda tek DELETE; notification_reads ON DELETE CASCADE ile gider.
export async function purgeOldNotifications(): Promise<number> {
  const res = await pool.query(
    "DELETE FROM notifications WHERE created_at < NOW() - make_interval(days => $1)",
    [NOTIFICATION_RETENTION_DAYS]
  );
  return res.rowCount ?? 0;
}
