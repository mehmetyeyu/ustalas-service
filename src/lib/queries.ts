import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { NotificationItem } from "./notificationKinds";
import type { UiVersion } from "./uiVersion";

// Sunucu verisi için sorgu anahtarları ve hook'lar (TanStack Query, bkz.
// src/components/QueryProvider.tsx). Bir sayfa sunucudan veri okurken fetch
// yazmak yerine buradaki hook'u kullanır; aynı veri sayfalar arasında
// önbellekten paylaşılır, aynı anda giden aynı istekler teke düşer.
//
// Anahtarlar tek yerden tanımlıdır — bir yazma işleminden sonra ilgili veriyi
// tazelemek için (queryClient.invalidateQueries({ queryKey: queryKeys.x }))
// aynı sabit kullanılır, elle yazılmış bir dizi ile sapma olmaz.
export const queryKeys = {
  me: ["me"] as const,
  services: ["services"] as const,
  suppliers: ["suppliers"] as const,
  kasalar: ["kasalar"] as const,
  customers: ["customers"] as const,
  companyInfo: ["company-info"] as const,
  // Ürünlerden türeyen listeler ortak "products" öneki altında — ürünle ilgili
  // herhangi bir değişiklikte invalidateQueries({ queryKey: queryKeys.products })
  // hepsini birden tazeler.
  products: ["products"] as const,
  productSizes: ["products", "sizes"] as const,
  productBrands: ["products", "brands"] as const,
  // Tedarikçi başına stoğu olan ürün kodları (sipariş formundaki öneriler).
  productStockCodes: (supplier: string) => ["products", "stock-codes", supplier] as const,
  productStockCodesAll: ["products", "stock-codes"] as const,
  // Siparişlerde gerçekten kullanılmış ödeme şekilleri (filtre seçenekleri).
  orderPaymentTypes: ["orders", "payment-types"] as const,
  // Çalışanlar listesi (filtre parametreleri anahtarın parçası) ve detay —
  // ortak "employees" öneki altında, bir yazmadan sonra hepsi birden tazelenir.
  employees: ["employees"] as const,
  employeeList: (params: string) => ["employees", "list", params] as const,
  employee: (id: string) => ["employees", "detail", id] as const,
  // Ön muhasebe: tedarikçi bakiyeleri ve kartı "suppliers" önekinde (dizinle
  // birlikte tazelenir), alış faturaları "purchase-bills" önekinde.
  supplierBalances: ["suppliers", "balances"] as const,
  supplierCard: (id: string) => ["suppliers", "card", id] as const,
  purchaseBills: ["purchase-bills"] as const,
  purchaseBillList: (params: string) => ["purchase-bills", "list", params] as const,
  purchaseBill: (id: string) => ["purchase-bills", "detail", id] as const,
  // Panel içi bildirimler (🔔): rozet sayısı ve liste ortak "notifications"
  // önekinde — push gelince/okundu işaretlenince ikisi birden tazelenir.
  notifications: ["notifications"] as const,
  notificationUnread: ["notifications", "unread"] as const,
  notificationList: ["notifications", "list"] as const,
};

// Önbelleği artık TanStack yönettiği için tarayıcının HTTP önbelleği (bazı
// GET route'larının Cache-Control başlığı) atlanır — yoksa invalidate sonrası
// yapılan yeniden çekme tarayıcıdan eski yanıtı alabilirdi.
export async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json() as Promise<T>;
}

// /api/auth/me yanıtı (snake_case) — bkz. src/app/api/auth/me/route.ts.
export interface MeResponse {
  username: string; role: string; permissions?: string[]; business_name?: string; panel_logo_url?: string | null;
  billing_status?: string | null; trial_ends_at?: string | null; plan?: string | null;
  billing_cancel_at_period_end?: boolean; billing_period_ends_at?: string | null; billing_last_payment_error?: string | null;
  addons?: string[];
  is_primary_admin?: boolean; onboarding_tour_completed_at?: string | null;
  support?: { by: string; read_only: boolean; exp_ms: number } | null;
  custom_order_no_enabled?: boolean; plate_required?: boolean;
  payment_types?: string[]; storage_overdue_months?: number; orders_default_date_filter?: string; order_line_display?: string[];
  ui_version?: UiVersion; ui_theme?: "system" | "light" | "dark"; ui_beta_version?: UiVersion | null;
}

// Oturum yoksa (401) hata değil null — "giriş yapılmamış" geçerli bir durum.
async function fetchMe(): Promise<MeResponse | null> {
  const res = await fetch("/api/auth/me", { cache: "no-store" });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`/api/auth/me → ${res.status}`);
  return res.json() as Promise<MeResponse>;
}

// Oturum + sık okunan firma ayarları. 5 dk taze sayılır: panel ile sipariş
// formu arasında gidip gelmek tekrar istemez. Genel Ayarlar kaydedilince
// (ve başka sekmede kaydedilince, bkz. AuthContext BroadcastChannel) anında
// tazelenir.
export function useMe() {
  return useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, staleTime: 5 * 60 * 1000 });
}

// --- Az değişen listeler -----------------------------------------------------
// Bir kez çekilip sayfalar arasında paylaşılır; aşağıdaki süre boyunca taze
// sayılır. Asıl tazelik, değiştiren işlemden sonra invalidate ile sağlanır
// (bkz. invalidateAfter) — süre sadece başka bir kullanıcının/cihazın
// yaptığı değişikliğin en geç ne zaman görüneceğini belirler.
const REFERENCE_STALE_MS = 10 * 60 * 1000;

export interface ServiceItem {
  id: number;
  name: string;
  price: number | string | null;
  tracks_size: boolean;
  bookable?: boolean;
  duration_minutes?: number | null;
}
export interface SupplierItem { id: number; name: string }
export interface KasaItem { id: number; name: string; linked_payment_type: string | null; currency: string }
export interface CustomerItem { id: number; name: string; phone: string | null; is_corporate?: boolean; discount_rate?: number | null; has_credit_limit?: boolean }

// enabled=false: liste yalnızca gerçekten gösterileceği an çekilsin (ör. sipariş
// listesinde sadece Filtrele modalı açıkken) — her istek ~40-50 ms sabit CPU.
export function useServices(enabled = true) {
  return useQuery({ queryKey: queryKeys.services, queryFn: () => fetchJson<ServiceItem[]>("/api/services"), staleTime: REFERENCE_STALE_MS, enabled });
}
export function useSuppliers(enabled = true) {
  return useQuery({ queryKey: queryKeys.suppliers, queryFn: () => fetchJson<SupplierItem[]>("/api/suppliers"), staleTime: REFERENCE_STALE_MS, enabled });
}
export function useKasalar() {
  return useQuery({ queryKey: queryKeys.kasalar, queryFn: () => fetchJson<KasaItem[]>("/api/kasalar"), staleTime: REFERENCE_STALE_MS });
}
// Siparişte/randevuda/tahsilatta otomatik kaydedildiği için diğerlerinden daha
// sık değişir — daha kısa süre taze sayılır (sipariş kaydı ayrıca invalidate eder).
export function useCustomers() {
  return useQuery({ queryKey: queryKeys.customers, queryFn: () => fetchJson<CustomerItem[]>("/api/customers"), staleTime: 2 * 60 * 1000 });
}
export function useProductSizes() {
  return useQuery({ queryKey: queryKeys.productSizes, queryFn: () => fetchJson<string[]>("/api/products/sizes"), staleTime: REFERENCE_STALE_MS });
}
export function useProductBrands() {
  return useQuery({ queryKey: queryKeys.productBrands, queryFn: () => fetchJson<string[]>("/api/products/brands"), staleTime: REFERENCE_STALE_MS });
}
// Stok bilgisi — satıştan/ürün girişinden hemen sonra doğru olmalı: kısa süre
// taze sayılır ve "products" öneki altında olduğu için sipariş/ürün kaydında
// invalidateAfter ile tazelenir (önceden form açık kaldıkça hiç yenilenmiyordu,
// biten kod önerilmeye devam ediyor, yeni gelen kod görünmüyordu).
export function useStockCodes(supplier: string) {
  const s = supplier.trim();
  return useQuery({
    queryKey: queryKeys.productStockCodes(s),
    queryFn: () => fetchJson<string[]>(`/api/products/stock-codes?supplier=${encodeURIComponent(s)}`),
    enabled: s !== "",
    staleTime: 30 * 1000,
  });
}
// Pahalı uç (Cari varsa firmanın tüm cari defterini FIFO ile hesaplar) ve
// yalnızca Filtrele modalında kullanılır — çağıran enabled'ı modal açıkken verir.
export function useOrderPaymentTypes(enabled = true) {
  return useQuery({ queryKey: queryKeys.orderPaymentTypes, queryFn: () => fetchJson<string[]>("/api/orders/payment-types"), staleTime: REFERENCE_STALE_MS, enabled });
}
// Çalışan verisi kasa/ödeme ile birlikte değişir — kısa süre taze sayılır,
// asıl tazelik yazmadan sonra invalidateAfter(..., "employee").
export function useEmployeeList<T>(params: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.employeeList(params), queryFn: () => fetchJson<T>(`/api/employees?${params}`), staleTime: 30 * 1000, enabled });
}
export function useEmployee<T>(id: string) {
  return useQuery({ queryKey: queryKeys.employee(id), queryFn: () => fetchJson<T>(`/api/employees/${id}`), staleTime: 30 * 1000 });
}
// Tedarikçi carisi ve alış faturaları — kasa/stokla birlikte değişir, kısa
// süre taze; asıl tazelik invalidateAfter(..., "purchase").
export function useSupplierBalances<T>(enabled = true) {
  return useQuery({ queryKey: queryKeys.supplierBalances, queryFn: () => fetchJson<T>("/api/suppliers?view=balances"), staleTime: 30 * 1000, enabled });
}
export function useSupplierCard<T>(id: string) {
  return useQuery({ queryKey: queryKeys.supplierCard(id), queryFn: () => fetchJson<T>(`/api/suppliers/${id}`), staleTime: 30 * 1000 });
}
export function usePurchaseBillList<T>(params: string, enabled = true) {
  return useQuery({ queryKey: queryKeys.purchaseBillList(params), queryFn: () => fetchJson<T>(`/api/purchase-bills?${params}`), staleTime: 30 * 1000, enabled });
}
export function usePurchaseBill<T>(id: string) {
  return useQuery({ queryKey: queryKeys.purchaseBill(id), queryFn: () => fetchJson<T>(`/api/purchase-bills/${id}`), staleTime: 30 * 1000 });
}
export function useCompanyInfo<T>() {
  return useQuery({ queryKey: queryKeys.companyInfo, queryFn: () => fetchJson<T>("/api/company-info"), staleTime: REFERENCE_STALE_MS });
}

// --- Panel içi bildirimler (🔔) ----------------------------------------------
// ARALIKLI SORGULAMA YOK (Vercel CPU): rozet sayısı panel açılışında, sayfa
// geçişinde (bayatsa, bkz. refreshNotificationBadge), bayatken pencereye
// dönüşte ve service worker bir push aldığında (public/push-sw.js →
// postMessage → invalidate) çekilir. Liste yalnızca zil açıkken.
export const NOTIFICATION_STALE_MS = 60 * 1000;
export interface NotificationListResponse { items: NotificationItem[]; unread: number }

async function fetchUnreadCount(): Promise<number> {
  return (await fetchJson<{ count: number }>("/api/notifications/unread-count")).count;
}

export function useNotificationUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.notificationUnread,
    queryFn: fetchUnreadCount,
    staleTime: NOTIFICATION_STALE_MS,
    // Genel varsayılan kapalı (bkz. QueryProvider); burada tek ucuz bir sayı,
    // yalnızca bayatsa (60 sn) çeker.
    refetchOnWindowFocus: true,
    enabled,
  });
}

// Sayfa geçişinde çağrılır: veri 60 sn'den tazeyse istek ATMAZ.
export function refreshNotificationBadge(queryClient: QueryClient) {
  return queryClient.prefetchQuery({ queryKey: queryKeys.notificationUnread, queryFn: fetchUnreadCount, staleTime: NOTIFICATION_STALE_MS });
}

export function useNotificationList(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.notificationList,
    queryFn: () => fetchJson<NotificationListResponse>("/api/notifications"),
    staleTime: NOTIFICATION_STALE_MS,
    enabled,
  });
}

// --- Yazma işlemlerinden sonra tazeleme ------------------------------------
// Hangi işlemin hangi listeleri değiştirdiği TEK yerde: sunucu bazı listeleri
// dolaylı olarak da değiştiriyor (sipariş kaydı yeni müşteri/tedarikçi/hizmet
// adını otomatik kaydeder — bkz. upsertDirectoryNames, resolveServiceIds,
// auto_register_customers; stok düşer). Yeni bir yazma yolu eklenirse buraya
// da eklenmeli, yoksa ilgili liste en fazla staleTime kadar eski kalır.
const AFFECTS = {
  // Toplu sipariş yazımı (Excel içe aktarma, toplu mevsim değişimi, teklif/
  // randevu dönüşümü): ne eklendiği bilinmediği için hepsi. Tek sipariş
  // kaydında bunun yerine invalidateAfterOrderSave — yalnızca gerçekten
  // değişen listeyi tazeler.
  order: [queryKeys.customers, queryKeys.suppliers, queryKeys.services, queryKeys.products, queryKeys.orderPaymentTypes],
  // Sipariş silindi: stok geri döner, ödeme şekli seçenekleri değişebilir.
  // Müşteri/tedarikçi/hizmet dizinleri silmeyle değişmez.
  orderDelete: [queryKeys.productStockCodesAll, queryKeys.orderPaymentTypes],
  // Toplu ödeme şekli değişimi: yalnızca filtre seçenekleri.
  orderPaymentType: [queryKeys.orderPaymentTypes],
  product: [queryKeys.suppliers, queryKeys.products],
  service: [queryKeys.services],
  supplier: [queryKeys.suppliers],
  kasa: [queryKeys.kasalar],
  // Tahsilat cari siparişin filtrede görünen ödeme şeklini değiştirir
  // (bkz. GET /api/orders/payment-types, "Karışık" vb.).
  customer: [queryKeys.customers, queryKeys.orderPaymentTypes],
  companyInfo: [queryKeys.companyInfo],
  // Teklif kaydı listede olmayan işlem adlarını Hizmetler'e ekler (resolveServiceIds).
  quote: [queryKeys.services],
  // Çalışan/maaş/ödeme: liste ve detay; ödeme kasa defterini de değiştirir
  // ama Kasa sayfası TanStack kullanmıyor (her açılışta çeker).
  employee: [queryKeys.employees],
  // Alış faturası/tedarikçi ödemesi: cari (suppliers öneki), fatura listesi,
  // stok (kalemli fatura), yeni tedarikçi adı (dizin).
  purchase: [queryKeys.suppliers, queryKeys.purchaseBills, queryKeys.products],
  // Bildirim okundu işaretlendi ya da service worker yeni bir push aldı:
  // rozet + liste.
  notification: [queryKeys.notifications],
} as const;

export function invalidateAfter(queryClient: QueryClient, what: keyof typeof AFFECTS) {
  return Promise.all(AFFECTS[what].map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}

// Tek bir sipariş kaydı (oluşturma/düzeltme) sonrası: sunucu yalnızca listede
// olmayan müşteri/tedarikçi/hizmet adını ekler (upsertDirectoryNames,
// resolveServiceIds — ikisi de tam ad eşleşmesi) ve müşteri telefonunu yalnızca
// boşsa doldurur. Önbellekteki listeye bakıp sadece gerçekten değişebilecek
// olanı tazeler — önceden her kayıtta 4-5 liste birden yeniden çekiliyordu
// (her biri ~40-50 ms sunucu CPU'su). Liste önbellekte yoksa ekranda da yoktur,
// tazelenecek bir şey yok (sonraki açılışta zaten çekilir).
export interface OrderWriteSummary {
  customer_name?: string | null;
  customer_phone?: string | null;
  lines: { service_name?: string | null; supplier?: string | null }[];
}

export function invalidateAfterOrderSave(queryClient: QueryClient, order: OrderWriteSummary) {
  const has = (list: { name: string }[] | undefined, name: string) => !list || list.some((x) => x.name === name);
  // Ödeme şekli seçenekleri ve stok kodu önerileri her zaman işaretlenir: ikisi
  // de genelde ekranda değildir (yalnızca bayat işaretlenir, istek gitmez);
  // düzeltmede silinen stoklu satırın iadesi de böylece kaçmaz. Ebat/marka
  // listeleri siparişle değişmez — "products" önekinin tamamı tazelenmez.
  const keys: (readonly unknown[])[] = [queryKeys.orderPaymentTypes, queryKeys.productStockCodesAll];

  const customer = (order.customer_name ?? "").trim();
  if (customer) {
    const list = queryClient.getQueryData<CustomerItem[]>(queryKeys.customers);
    const phone = (order.customer_phone ?? "").trim();
    const known = list?.find((c) => c.name === customer);
    if (list && (!known || (phone && !known.phone))) keys.push(queryKeys.customers);
  }
  const services = queryClient.getQueryData<ServiceItem[]>(queryKeys.services);
  if (order.lines.some((l) => (l.service_name ?? "").trim() && !has(services, (l.service_name ?? "").trim()))) keys.push(queryKeys.services);
  const suppliers = queryClient.getQueryData<SupplierItem[]>(queryKeys.suppliers);
  if (order.lines.some((l) => (l.supplier ?? "").trim() && !has(suppliers, (l.supplier ?? "").trim()))) keys.push(queryKeys.suppliers);

  return Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })));
}
