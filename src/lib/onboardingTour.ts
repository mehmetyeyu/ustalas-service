// Panele ilk girişte gösterilen kısa tanıtım turu — bkz. src/components/
// OnboardingTour.tsx (asıl UI), src/app/admin/layout.tsx (tetikleme),
// database/schema.sql users.onboarding_tour_completed_at notu.
export interface OnboardingTourUser {
  role: string;
  isPrimaryAdmin: boolean;
  // tenants.trial_ends_at — YALNIZCA kendi kendine kayıt akışından
  // (bkz. src/lib/provisionTenant.ts, startTrial:true) geçen firmalarda
  // dolar ve bir daha ASLA null'a dönmez/güncellenmez (bkz. o dosyadaki
  // not). Süper Admin panelinden veya scripts/create-tenant.mjs ile elle
  // eklenen firmalarda (Ustalas, FB Lastik vb.) hep null. billing_status
  // yerine bunun kullanılmasının sebebi: billing_status zamanla
  // 'trialing'den 'active'e/'past_due'ya değişir, trial_ends_at ise
  // firmanın NASIL oluşturulduğunun kalıcı bir izidir.
  trialEndsAt: string | Date | null;
  onboardingTourCompletedAt: string | Date | null;
}

// Sadece kendi kendine kayıt olmuş bir firmanın BİRİNCİL Yöneticisi'ne
// gösterilir — is_primary_admin tek başına yetmez, çünkü Ustalas/FB Lastik
// gibi elle provizyon edilmiş firmaların da birincil admini vardır (bkz.
// trialEndsAt notu). Sonradan eklenen personel/ikinci kullanıcı hiçbir
// zaman is_primary_admin=true olamaz (bkz. database/schema.sql
// users_single_primary_admin), dolayısıyla bu turu hiç görmez — bilinçli
// bir seçim: "az önce siz kayıt oldunuz" çerçevesi onlar için anlamsız
// olurdu (bkz. görev notu, hafif bir personel versiyonu şimdilik kapsam
// dışı bırakıldı).
export function shouldShowOnboardingTour(user: OnboardingTourUser): boolean {
  if (user.role !== "admin") return false;
  if (!user.isPrimaryAdmin) return false;
  if (!user.trialEndsAt) return false;
  if (user.onboardingTourCompletedAt) return false;
  return true;
}

export interface OnboardingTourStep {
  id: string;
  // Bir navItems.href'iyle (bkz. admin/layout.tsx data-tour-target) ya da
  // Ayarlar menüsü tetikleyicisini işaret eden "ayarlar" ile eşleşir.
  target: string;
  title: string;
  body: string;
}

// Menü gruplarının sırasını izler (Operasyon → Cari → Finans → Satış & Randevu, bkz.
// src/lib/adminNav.ts). Güncellendi 2026-12-01: Teklifler, Tedarikçiler (ön
// muhasebe), Masraflar/Çalışanlar eklendi; kayıt artık işletme adı sormadığı
// için son adım Genel Ayarlar'ı da hatırlatır.
export const ONBOARDING_TOUR_STEPS: OnboardingTourStep[] = [
  {
    id: "orders",
    target: "/admin/orders",
    title: "Siparişler",
    body: "Girişte karşınıza çıkan ekran — tüm siparişleriniz. Müşteri geldiğinde “+ Sipariş Ekle” ile plaka ve yapılan işlemleri girersiniz; ödemeyi kapatırken nakit, kart, cari ya da Mail Order seçersiniz. Sol menü gruplanmıştır: en sık kullandıklarınız Operasyon'da, az kullanılanlar en altta.",
  },
  {
    id: "products",
    target: "/admin/products",
    title: "Ürünler",
    body: "Stoktaki lastik/jant partileriniz. Stok elle ya da Alış Faturaları'ndan girer; siparişte satılan parti stoktan kendiliğinden düşer.",
  },
  {
    id: "storage",
    target: "/admin/storage",
    title: "Depolama",
    body: "Mevsimlik lastik oteliniz: hangi müşterinin lastiği hangi depo numarasında, ne zamandan beri duruyor; teslim ve değişim buradan yapılır.",
  },
  {
    id: "customers",
    target: "/admin/customers",
    title: "Müşteriler",
    body: "Müşteri dizininiz ve Cari (borç/alacak) takibi. “Cari” ile kapatılan sipariş tutarı müşterinin borcuna yazılır, tahsilatlar buradan alınır.",
  },
  {
    id: "suppliers",
    target: "/admin/suppliers",
    title: "Tedarikçiler",
    body: "Distribütörlere borcunuz ve vadeler. Alış faturası girince lastikler stoğa işlenir; ödeme en eski faturadan düşer, Mail Order tahsilatları da o tedarikçinin borcundan kendiliğinden düşer. Başlarken her tedarikçi için açılış bakiyesini girin.",
  },
  {
    id: "kasa",
    target: "/admin/kasa",
    title: "Kasa",
    body: "Kasa(lar)ınızın canlı defteri — nakit tahsilatlar, masraflar, personel ve tedarikçi ödemeleri tek listede bakiyeyle birleşir. Masraflar ve Çalışanlar da Finans grubunda.",
  },
  {
    id: "reports",
    target: "/admin/reports",
    title: "Raporlar",
    body: "Ciro, maliyet, masraf ve kârınızı ay/yıl bazında takip edersiniz. Tutarlar KDV dahildir.",
  },
  {
    id: "quotes",
    target: "/admin/quotes",
    title: "Teklifler",
    body: "Müşteriye fiyat teklifi hazırlayıp yazdırır ya da paylaşırsınız; kabul edilen teklif tek tıkla siparişe dönüşür.",
  },
  {
    id: "appointments",
    target: "/admin/appointments",
    title: "Randevular",
    body: "Müşterileriniz kendi bağlantınızdan online randevu alır; onayladığınız randevuyu tek tıkla siparişe çevirirsiniz. Telefonla gelen randevuları ve hatırlatmaları Takvim'e not olarak girebilirsiniz.",
  },
  {
    id: "help",
    target: "ayarlar",
    title: "Ayarlar ve Kullanım Kılavuzu",
    body: "Önce Genel Ayarlar'dan işletme adınızı ve logonuzu girin; Kullanıcılar'dan personel ekleyip her birinin neyi görebileceğini seçin. Ayarlar altındaki Kullanım Kılavuzu'nda tüm sayfaların ayrıntılı anlatımı her zaman sizi bekliyor.",
  },
];
