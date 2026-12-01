import { hasPermission, type PermissionUser } from "./permissions";
import { isAccountingEnabled, isEmployeesEnabled } from "./modules";

// Panel menüsü — hem panel layout'u (src/app/admin/layout.tsx) hem panelin
// dışındaki sipariş formu ("/", yeni görünümde aynı sol menüyle açılır, bkz.
// components/v2/StandaloneShellV2) buradan okur.

// `resource: null` → her authenticated kullanıcıya (admin da staff da) her
// zaman görünür. staff için görünürlük ilgili "<resource>.view" iznine bağlı
// — bkz. src/lib/permissions.ts (aynı kaynak/aksiyon taksonomisi).
// Menü dört gruba ayrılır (kullanıcı kararı 2026-12-01: başlıklı, hep açık —
// 16 madde tek listede küçük ekranda kaydırma istiyordu). En sık kullanılanlar
// en üstte (Operasyon); az kullanılanlar en altta (Satış & Randevu). Grup
// sırası NAV_GROUPS, grup içi sıra bu dizideki sıra. "Yeni" rozeti yalnızca
// gerçekten yeni olanda.
export const NAV_GROUPS = ["Operasyon", "Cari", "Finans", "Satış & Randevu"] as const;
export type NavGroup = (typeof NAV_GROUPS)[number];

export const NAV_ITEMS = [
  { href: "/admin/orders", label: "Siparişler", resource: "orders", group: "Operasyon" },
  { href: "/admin/products", label: "Ürünler", resource: "products", group: "Operasyon" },
  { href: "/admin/storage", label: "Depolama", resource: "storage", group: "Operasyon" },
  { href: "/admin/shared-stock", label: "Paylaşılan Stok", resource: "shared_stock", group: "Operasyon" },

  { href: "/admin/customers", label: "Müşteriler", resource: "customers", group: "Cari" },
  { href: "/admin/suppliers", label: "Tedarikçiler", resource: "suppliers", group: "Cari" },
  // Ön muhasebe (src/lib/modules.ts isAccountingEnabled).
  { href: "/admin/alis-faturalari", label: "Alış Faturaları", resource: "purchases", module: "accounting", isNew: true, group: "Cari" },

  { href: "/admin/kasa", label: "Kasa", resource: "kasa", group: "Finans" },
  { href: "/admin/expenses", label: "Masraflar", resource: "expenses", group: "Finans" },
  // Ücretli ek özellik (src/lib/addons.ts) — yalnızca firmada açıkken görünür.
  { href: "/admin/invoices", label: "Faturalar", resource: "invoices", addon: "einvoice", group: "Finans" },
  // Yalnızca Yönetici (maaş bilgisi hassas) ve kapatılabilir modül
  // (src/lib/modules.ts) — personelde ve kapalıyken menüde görünmez.
  { href: "/admin/calisanlar", label: "Çalışanlar", resource: "employees", module: "employees", adminOnly: true, group: "Finans" },
  { href: "/admin/reports", label: "Raporlar", resource: "reports", group: "Finans" },

  { href: "/admin/services", label: "Hizmetler", resource: "services", group: "Satış & Randevu" },
  { href: "/admin/quotes", label: "Teklifler", resource: "quotes", group: "Satış & Randevu" },
  { href: "/admin/appointments", label: "Randevular", resource: "appointments", group: "Satış & Randevu" },
  { href: "/admin/takvim", label: "Takvim", resource: "calendar", group: "Satış & Randevu" },
  // Hizmet fiyatları teklif ve online randevuda da kullanılır.

] as const;

// Görünür maddeleri grup başlıklarıyla döner; boş grup (personelde izni
// olmayan) hiç çıkmaz.
export function groupNav<T extends { href: string; group?: string }>(items: readonly T[]): { label: string; items: T[] }[] {
  return NAV_GROUPS
    .map((g) => ({ label: g as string, items: items.filter((i) => (i.group ?? "Operasyon") === g) }))
    .filter((g) => g.items.length > 0);
}

// Kullanıcılar/Genel Ayarlar hiçbir zaman staff'a devredilemez (bkz. plan) —
// bu ikisi resource=null DEĞİL, "adminOnly" — staff için filtrelenirken
// koşulsuz elenir.
export const SETTINGS_ITEMS = [
  { href: "/admin/profile", label: "Profil", adminOnly: false },

  { href: "/admin/users", label: "Kullanıcılar", adminOnly: true },
  { href: "/admin/audit-log", label: "Aktivite Geçmişi", adminOnly: true },
  { href: "/admin/settings", label: "Genel Ayarlar", adminOnly: true },
  { href: "/admin/appointments/ayarlar", label: "Randevu Ayarları", adminOnly: true },
  { href: "/admin/appointments/gorunum", label: "Randevu Görünümü", adminOnly: true },
  // billing_status='exempt' (Ustalas, FB Lastik, Süper Admin'den elle
  // eklenenler) hiç faturalandırmaya girmez — bu firmalara "Abonelik"
  // menüsü hiç gösterilmez, bkz. görünürlük filtresi (visibleAdminNav).
  { href: "/admin/billing", label: "Abonelik", adminOnly: true },
    { href: "/admin/destek", label: "Destek", adminOnly: false },
  { href: "/admin/help", label: "Kullanım Kılavuzu", adminOnly: false },

] as const;

export type NavItem = { href: string; label: string; isNew?: boolean; group?: string };

export const ROLE_LABELS: Record<string, string> = { admin: "Yönetici", staff: "Personel", super_admin: "Süper Admin" };

// Yüklenirken tüm linkler gösterilir (kısa an) — asıl erişim zaten
// middleware + her sayfanın kendi guard'ı ile korunuyor, bu sadece menünün
// görünürlüğü. admin için filtreleme hiç uygulanmaz (her zaman tam liste).
export function visibleAdminNav(
  user: (PermissionUser & { billingStatus: string | null; addons?: string[] }) | null,
  loading: boolean
): { navItems: readonly NavItem[]; settingsItems: readonly NavItem[] } {
  // Ek özellik menüleri yüklenirken de gizli — kapalı firmada bir an bile
  // görünmesin.
  const addonOk = (item: (typeof NAV_ITEMS)[number]) =>
    (!("addon" in item) || (!loading && !!user?.addons?.includes(item.addon))) &&
    (!("module" in item) || (item.module === "accounting" ? isAccountingEnabled({ addons: user?.addons }) : isEmployeesEnabled({ addons: user?.addons })));
  const navItems: readonly NavItem[] = (loading || user?.role === "admin"
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => user && !("adminOnly" in item) && hasPermission(user, `${item.resource}.view`))).filter(addonOk);
  const settingsItems = (loading || user?.role === "admin"
    ? SETTINGS_ITEMS
    : SETTINGS_ITEMS.filter((item) => !item.adminOnly)
  ).filter((item) => item.href !== "/admin/billing" || (!loading && user?.billingStatus !== "exempt"));
  return { navItems, settingsItems };
}

// Yeni görünüm yan menüsü: /api/auth/me gelmeden (açılışta) tarayıcıdaki
// kopyadan (src/lib/shellCache.ts) hangi öğelerin görüneceği. Kopya yoksa
// boş — izni olmayana bir an tüm menü gösterilmesin.
export function cachedAdminNav(
  cache: { nav: string[]; settings: string[] } | null
): { navItems: readonly NavItem[]; settingsItems: readonly NavItem[] } {
  if (!cache) return { navItems: [], settingsItems: [] };
  return {
    navItems: NAV_ITEMS.filter((i) => cache.nav.includes(i.href)),
    settingsItems: SETTINGS_ITEMS.filter((i) => cache.settings.includes(i.href)),
  };
}
