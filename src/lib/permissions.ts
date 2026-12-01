// Sayfa/aksiyon bazlı yetki sistemi — tek doğruluk kaynağı. Hem sunucu (API
// route'lar, middleware) hem istemci (nav filtreleme, sayfa guard'ları)
// tarafından import edilir; DB'ye dokunmaz, saf fonksiyonlardır.
//
// `admin` rolü her zaman tam yetkilidir, bu dosyadaki kontrolleri hiç görmez.
// `staff` rolü için erişim, kullanıcının `permissions` dizisindeki
// "kaynak.aksiyon" (ör. "orders.view") kayıtlarıyla belirlenir.

export const RESOURCE_ACTIONS = {
  orders: ["view", "edit", "delete", "approve"],
  // Randevu ekleme/düzenleme izni yok: randevular yalnızca web sitesindeki
  // widget'tan gelir, personelin elle girdiği kayıtlar Takvim'dedir
  // (calendar.*). Bu iki izni kullanan bir ekran hiç yapılmadı, kaldırıldı
  // (kullanıcı kararı 2026-12-01) — uçlar artık yalnızca Yönetici'ye açık.
  appointments: ["view", "delete", "approve"],
  calendar: ["view", "create", "edit", "delete"],
  reports: ["view"],
  services: ["view", "create", "edit", "delete"],
  storage: ["view", "create", "edit", "delete"],
  products: ["view", "create", "edit", "delete"],
  customers: ["view", "create", "edit", "delete", "manage_balance"],
  // manage_balance: tedarikçi carisi — ödeme yapma, açılış bakiyesi (ön
  // muhasebe, bkz. docs/on-muhasebe-tasarim.md). Bakiyeleri görmek view ister.
  suppliers: ["view", "create", "edit", "delete", "manage_balance"],
  // Alış faturası: girmek stoğa ve cariye yazar; silmek ikisini de geri alır.
  purchases: ["view", "create", "delete"],
  expenses: ["view", "create", "edit", "delete"],
  kasa: ["view", "manage"],
  shared_stock: ["view"],
  // view_cost: teklif ekranında satır maliyeti/kârı görmek (çıktıda hiçbir
  // zaman yok) — fiyatı veren personel her zaman maliyeti görmek zorunda değil.
  quotes: ["view", "create", "edit", "delete", "convert", "view_cost"],
  // e-Fatura / e-Arşiv (ücretli ek özellik, bkz. docs/e-fatura-tasarim.md).
  // issue: fatura kesmek/tekrar denemek; cancel: e-Arşiv iptali. Sağlayıcı
  // bağlantısı ve ayarları yalnızca admin.
  invoices: ["view", "issue", "cancel"],
  // Çalışanlar burada YOK: maaş bilgisi hassas, modül yalnızca Yönetici'ye açık
  // (kullanıcı kararı 2026-11-30) — Kullanıcılar/Genel Ayarlar gibi
  // devredilemez, bkz. PAGE_RESOURCE "__admin_only__" ve employeesGuard.
} as const;

// Yalnızca ilgili ek özellik açıkken anlamlı kaynaklar — personel izin
// ekranında ek özellik kapalıysa gizlenir.
export const ADDON_RESOURCES: Partial<Record<Resource, string>> = { invoices: "einvoice" };

export type Resource = keyof typeof RESOURCE_ACTIONS;

// Tüm geçerli "kaynak.aksiyon" anahtarlarının düz listesi — kullanıcı
// oluşturma/güncellemede gelen `permissions` değerlerini doğrulamak için.
export const ALL_PERMISSION_KEYS: string[] = Object.entries(RESOURCE_ACTIONS).flatMap(
  ([resource, actions]) => actions.map((action) => `${resource}.${action}`)
);

export function isValidPermissionKey(key: string): boolean {
  return ALL_PERMISSION_KEYS.includes(key);
}

export interface PermissionUser {
  role: string;
  permissions?: string[] | null;
}

export function hasPermission(user: PermissionUser, key: string): boolean {
  if (user.role === "admin") return true;
  return (user.permissions ?? []).includes(key);
}

// Sayfa yolu → kaynak eşlemesi (middleware ve istemci sayfa guard'ları için).
// `resource: null` → herhangi bir oturum açmış kullanıcıya açık (ör. Profil).
// `resource: "__admin_only__"` → devredilemez, her zaman sadece role==='admin'.
export const PAGE_RESOURCE: { prefix: string; resource: Resource | null | "__admin_only__" }[] = [
  { prefix: "/admin/orders", resource: "orders" },
  // Daha spesifik olan /admin/appointments/ayarlar ve /admin/appointments/gorunum
  // altta genel appointments eşleşmesinden ÖNCE gelmeli — canAccessPath ilk
  // eşleşeni kullanıyor (.find).
  { prefix: "/admin/appointments/ayarlar", resource: "__admin_only__" },
  { prefix: "/admin/appointments/gorunum", resource: "__admin_only__" },
  { prefix: "/admin/appointments", resource: "appointments" },
  { prefix: "/admin/takvim", resource: "calendar" },
  { prefix: "/admin/reports", resource: "reports" },
  { prefix: "/admin/services", resource: "services" },
  { prefix: "/admin/storage", resource: "storage" },
  { prefix: "/admin/products", resource: "products" },
  { prefix: "/admin/customers", resource: "customers" },
  { prefix: "/admin/suppliers", resource: "suppliers" },
  { prefix: "/admin/alis-faturalari", resource: "purchases" },
  { prefix: "/admin/expenses", resource: "expenses" },
  { prefix: "/admin/calisanlar", resource: "__admin_only__" },
  { prefix: "/admin/kasa", resource: "kasa" },
  { prefix: "/admin/shared-stock", resource: "shared_stock" },
  { prefix: "/admin/quotes", resource: "quotes" },
  { prefix: "/admin/invoices", resource: "invoices" },
  // Araç kartı sipariş geçmişini (tutarlarla) gösterir.
  { prefix: "/admin/vehicles", resource: "orders" },
  { prefix: "/admin/billing", resource: null },
  { prefix: "/admin/profile", resource: null },
  // Destek Talepleri, herhangi bir kaynak iznine bağlı değil — panele giren
  // her kullanıcı (Yönetici veya Personel) bir destek talebi açabilmeli,
  // sorunu ilk fark eden genelde personeldir (kullanıcı kararı).
  { prefix: "/admin/destek", resource: null },
  { prefix: "/admin/users", resource: "__admin_only__" },
  { prefix: "/admin/settings", resource: "__admin_only__" },
  { prefix: "/admin/audit-log", resource: "__admin_only__" },
];

export function canAccessPath(user: PermissionUser, pathname: string): boolean {
  if (user.role === "admin") return true;
  const match = PAGE_RESOURCE.find((r) => pathname.startsWith(r.prefix));
  if (!match || match.resource === null) return true;
  if (match.resource === "__admin_only__") return false;
  return hasPermission(user, `${match.resource}.view`);
}

// staff girişte ("/admin/login" sonrası) veya "/" sipariş formundan panele
// dönerken hangi sayfaya yönlendirileceğini belirler — src/app/admin/layout.tsx
// içindeki navItems ile aynı öncelik sırası. Kullanıcının erişebildiği ilk
// sayfayı döner; hiçbir sayfa izni yoksa null (o zaman header'da panel linki
// gösterilmez, sadece çıkış).
const LANDING_ORDER: Resource[] = [
  "orders", "appointments", "calendar", "storage", "products", "reports", "kasa", "expenses", "services", "customers", "suppliers", "purchases", "shared_stock", "quotes", "invoices",
];

export function getDefaultAdminPath(user: PermissionUser): string | null {
  // Süper admin hiçbir firmaya (tenant) ait değil, normal /admin/* kaynak
  // sistemine hiç girmez — bkz. src/app/super-admin/, src/middleware.ts.
  if (user.role === "super_admin") return "/super-admin";
  if (user.role === "admin") return "/admin/orders";
  for (const resource of LANDING_ORDER) {
    if (!hasPermission(user, `${resource}.view`)) continue;
    // Yol, kaynak adından değil sayfa tablosundan: kaynak adı her zaman URL
    // değil (calendar → /admin/takvim, shared_stock → /admin/shared-stock).
    // Önceden `/admin/${resource}` üretiliyordu,
    // bu kaynaklarda personel olmayan bir sayfaya düşüyordu.
    const page = PAGE_RESOURCE.find((r) => r.resource === resource);
    if (page) return page.prefix;
  }
  return null;
}
