import { canAccessPath, hasPermission, type PermissionUser } from "./permissions";

// Panel içi bildirimler (🔔, bkz. src/lib/notifications.ts) — saf kurallar.
// Hem sunucu (kime push gider, listede kim neyi görür) hem istemci (zil)
// buradan okur; DB'ye dokunmaz.
//
// Bildirim satırı FİRMA düzeyinde tek satırdır (kullanıcı başına çoğaltılmaz):
// türü (kind) kaydedilir, kimin göreceği OKUMA anında okuyanın izninden
// türetilir. Böylece bir personelin izni sonradan değişince geçmiş bildirimler
// de kendiliğinden görünür/gizlenir; push hedeflemesi de aynı kuralı kullanır.

// Tür → görmek için gereken izin. null = firmanın her aktif kullanıcısı
// (Destek Talepleri gibi kaynak iznine bağlı olmayan özellikler, bkz.
// PAGE_RESOURCE "/admin/destek"). Yönetici (role=admin) her türü görür.
export const NOTIFICATION_KIND_PERMISSION = {
  // Yeni randevu talebi (public form) ya da Yönetici'nin elle eklediği randevu.
  appointment_new: "appointments.view",
  // Sabah özeti: "Bugün 5 randevu var — ilki 09:30 …".
  appointment_digest: "appointments.view",
  // Bakiyeler finansal veri: müşteri sözü yalnızca müşteri, tedarikçi vadesi
  // yalnızca tedarikçi görüntüleme izni olana.
  payment_promise: "customers.view",
  supplier_due: "suppliers.view",
  // Süper Admin destek talebine cevap yazdı.
  support_reply: null,
} as const satisfies Record<string, string | null>;

export type NotificationKind = keyof typeof NOTIFICATION_KIND_PERMISSION;

export const NOTIFICATION_KINDS = Object.keys(NOTIFICATION_KIND_PERMISSION) as NotificationKind[];

// Bağlantı açılamıyorsa (ör. Takvim izni olmayan personele sabah özeti
// Takvim'i gösterir) türün herkesin görebildiği ana sayfasına düşülür.
const KIND_FALLBACK_URL: Record<NotificationKind, string> = {
  appointment_new: "/admin/appointments",
  appointment_digest: "/admin/appointments",
  payment_promise: "/admin/customers",
  supplier_due: "/admin/suppliers",
  support_reply: "/admin/destek",
};

export function isNotificationKind(v: unknown): v is NotificationKind {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(NOTIFICATION_KIND_PERMISSION, v);
}

export function canSeeNotificationKind(user: PermissionUser, kind: NotificationKind): boolean {
  if (user.role === "super_admin") return false; // firmanın paneli değil
  const perm = NOTIFICATION_KIND_PERMISSION[kind];
  return perm === null || hasPermission(user, perm);
}

export function visibleNotificationKinds(user: PermissionUser): NotificationKind[] {
  return NOTIFICATION_KINDS.filter((k) => canSeeNotificationKind(user, k));
}

// Okuyanın açabileceği bağlantı. Yalnızca panel içi göreli yollar; dışarıya
// (//, http:) giden bir şey kaydedilmiş olsa bile kullanılmaz.
export function notificationHref(user: PermissionUser, kind: NotificationKind, url: string | null | undefined): string {
  const fallback = KIND_FALLBACK_URL[kind];
  if (!url || !url.startsWith("/") || url.startsWith("//")) return fallback;
  const path = url.split(/[?#]/)[0];
  return canAccessPath(user, path) ? url : fallback;
}

// Push planı: firma başına bildirimleri, o firmanın aboneleri arasından türü
// görebilenlere dağıtır (bağlantı da kişiye göre çözülür).
export interface PushTarget<S> { tenantId: number; user: PermissionUser; sub: S }
export interface PlannedNotification { tenantId: number; kind: NotificationKind; title: string; body: string; url: string }

export function planNotificationPushes<S>(
  notifications: PlannedNotification[],
  targets: PushTarget<S>[],
): { sub: S; payload: { title: string; body: string; url: string } }[] {
  const byTenant = new Map<number, PushTarget<S>[]>();
  for (const t of targets) {
    const list = byTenant.get(t.tenantId) ?? [];
    list.push(t);
    byTenant.set(t.tenantId, list);
  }
  const out: { sub: S; payload: { title: string; body: string; url: string } }[] = [];
  for (const n of notifications) {
    for (const t of byTenant.get(n.tenantId) ?? []) {
      if (!canSeeNotificationKind(t.user, n.kind)) continue;
      out.push({ sub: t.sub, payload: { title: n.title, body: n.body, url: notificationHref(t.user, n.kind, n.url) } });
    }
  }
  return out;
}

// GET /api/notifications öğesi (url okuyana göre çözülmüş, bkz. notificationHref).
export interface NotificationItem {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  url: string;
  created_at: string;
  read: boolean;
}

// "az önce", "5 dk önce", "3 sa önce", "dün", "4 gün önce" — zildeki liste.
export function formatNotificationAge(createdAt: string | Date, now: Date = new Date()): string {
  const t = typeof createdAt === "string" ? new Date(createdAt) : createdAt;
  const sec = Math.max(0, Math.floor((now.getTime() - t.getTime()) / 1000));
  if (sec < 60) return "az önce";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} dk önce`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} sa önce`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "dün" : `${days} gün önce`;
}

// --- Sabah randevu özeti ------------------------------------------------------

// Türkiye sabit UTC+3 (bkz. src/app/api/appointments/route.ts istanbulMidnightUTC):
// İstanbul takvim gününün [başı, ertesi gün başı) aralığı, UTC olarak.
export function istanbulDayRangeUtc(day: string): { start: Date; end: Date } {
  const [y, m, d] = day.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - 1, d, -3, 0, 0));
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

const istanbulTime = new Intl.DateTimeFormat("tr-TR", { timeZone: "Europe/Istanbul", hour: "2-digit", minute: "2-digit", hour12: false });

export function formatIstanbulTime(d: Date): string {
  return istanbulTime.format(d);
}

export interface AppointmentDigestInput {
  day: string; // YYYY-MM-DD (İstanbul)
  total: number;
  pending: number; // onay bekleyen (BEKLEMEDE)
  firstAt: Date;
  firstName: string | null;
  firstPlate: string | null;
}

export function buildAppointmentDigest(d: AppointmentDigestInput): { title: string; body: string; url: string } | null {
  if (d.total <= 0) return null;
  const who = [d.firstName?.trim() || null, d.firstPlate?.trim() ? `(${d.firstPlate.trim()})` : null].filter(Boolean).join(" ");
  const first = `${formatIstanbulTime(d.firstAt)}${who ? `, ${who}` : ""}`;
  const pending = d.pending > 0
    ? (d.total === 1 ? " Onay bekliyor." : ` ${d.pending === d.total ? "Hepsi" : `${d.pending} tanesi`} onay bekliyor.`)
    : "";
  return {
    title: `Bugün ${d.total} randevu var`,
    body: d.total === 1 ? `Saat ${first}.${pending}` : `İlki ${first}.${pending}`,
    url: `/admin/takvim?gun=${d.day}`,
  };
}
