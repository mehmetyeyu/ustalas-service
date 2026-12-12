"use client";

import { useAddon } from "../AuthContext";

// Panel içi kullanım kılavuzu — /admin panelindeki her sayfanın ne işe
// yaradığını ve nasıl kullanıldığını anlatır. Statik içerik, tüm oturum
// açmış kullanıcılara (admin + staff) açıktır (bkz. layout.tsx
// settingsItems, adminOnly: false — Profil sayfasıyla aynı görünürlük).

type Role = "admin" | "staff" | "all";

const ROLE_STYLE: Record<Role, string> = {
  admin: "bg-rose-100 text-rose-700",
  staff: "bg-blue-100 text-blue-700",
  all: "bg-green-100 text-green-700",
};
const ROLE_LABEL: Record<Role, string> = {
  admin: "Yönetici",
  staff: "Yönetici + izinli Personel",
  all: "Herkes",
};

function RoleBadge({ role }: { role: Role }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap px-2 py-0.5 rounded-full text-[11px] font-semibold ${ROLE_STYLE[role]}`}>
      {ROLE_LABEL[role]}
    </span>
  );
}

// addon: yalnızca o ücretli ek modül açık firmalarda görünür (src/lib/addons.ts).
const TOC: { group: string; items: { href: string; label: string; addon?: "einvoice" }[] }[] = [
  { group: "Başlarken", items: [{ href: "#giris", label: "Roller ve Giriş" }] },
  {
    group: "Sipariş",
    items: [
      { href: "#yeni-siparis", label: "Yeni Sipariş" },
      { href: "#siparis-listesi", label: "Sipariş Listesi" },
      { href: "#odeme", label: "Ödeme & Kapatma" },
      { href: "#teklifler", label: "Teklifler" },
      { href: "#arac-karti", label: "Araç Kartı" },
    ],
  },
  {
    group: "Stok & Depo",
    items: [
      { href: "#urunler", label: "Ürün Kataloğu" },
      { href: "#depolama", label: "Depolama" },
      { href: "#paylasilan-stok", label: "Paylaşılan Stok" },
    ],
  },
  {
    group: "Müşteri İlişkileri",
    items: [
      { href: "#musteriler", label: "Müşteriler & Cari" },
      { href: "#kurumsal", label: "Kurumsal Müşteri & Filo" },
      { href: "#tedarikciler", label: "Tedarikçiler & Alış Faturaları" },
      { href: "#randevular", label: "Online Randevu" },
      { href: "#takvim", label: "Takvim" },
    ],
  },
  {
    group: "İşletme",
    items: [
      { href: "#hizmetler", label: "Hizmetler & Fiyatlar" },
      { href: "#masraflar", label: "Masraflar" },
      { href: "#calisanlar", label: "Çalışanlar" },
      { href: "#kasa", label: "Kasa" },
      { href: "#raporlar", label: "Raporlar" },
      { href: "#efatura", label: "e-Fatura / e-Arşiv", addon: "einvoice" },
    ],
  },
  {
    group: "Yönetim",
    items: [
      { href: "#kullanicilar", label: "Kullanıcılar" },
      { href: "#aktivite", label: "Aktivite Geçmişi" },
      { href: "#ayarlar", label: "Genel Ayarlar" },
      { href: "#profil", label: "Profil & Görünüm" },
      { href: "#bildirimler", label: "Bildirimler" },
      { href: "#destek", label: "Destek" },
      { href: "#abonelik", label: "Abonelik" },
    ],
  },
];

function Section({
  id,
  title,
  path,
  role,
  lede,
  children,
}: {
  id: string;
  title: string;
  path?: string;
  role: Role;
  lede: string;
  children?: React.ReactNode;
}) {
  return (
    <section id={id} className="bg-white rounded-xl shadow-sm p-5 sm:p-6 scroll-mt-20">
      <div className="flex items-start justify-between gap-3 flex-wrap mb-1">
        <h2 className="text-lg font-bold text-gray-800">{title}</h2>
        <RoleBadge role={role} />
      </div>
      {path && <p className="text-xs font-mono text-gray-400 mb-2">{path}</p>}
      <p className="text-sm text-gray-600 leading-relaxed mb-3">{lede}</p>
      {children}
    </section>
  );
}

function List({ children }: { children: React.ReactNode }) {
  return <ul className="text-sm text-gray-600 leading-relaxed space-y-2 list-disc pl-5 marker:text-blue-500">{children}</ul>;
}

function SubHeading({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-bold uppercase tracking-wide text-gray-400 mt-5 mb-2 first:mt-0">{children}</h3>;
}

export default function HelpPage() {
  const einvoice = useAddon("einvoice");
  const toc = TOC.map((g) => ({ ...g, items: g.items.filter((it) => !it.addon || einvoice) }));
  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-800 mb-1">Kullanım Kılavuzu</h1>
      <p className="text-sm text-gray-500 mb-6 max-w-2xl">
        Panelin tüm sayfalarının nasıl çalıştığını anlatan referans. Her bölümün başında o sayfayı kimlerin
        kullanabileceği belirtilir — <RoleBadge role="admin" /> yalnızca Yönetici, <RoleBadge role="staff" /> Personel&apos;e
        ayrıca izin verilmesi gerekir, <RoleBadge role="all" /> oturum açan herkes.
      </p>

      <div className="flex flex-col sm:flex-row gap-6">
        <aside className="w-full sm:w-52 shrink-0">
          <details className="sm:hidden bg-white rounded-lg border border-gray-200 p-3 mb-4">
            <summary className="text-sm font-medium text-gray-700 cursor-pointer select-none">İçindekiler</summary>
            <nav className="mt-3 flex flex-col gap-3">
              {toc.map((g) => (
                <div key={g.group}>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1">{g.group}</p>
                  <div className="flex flex-col">
                    {g.items.map((it) => (
                      <a key={it.href} href={it.href} className="text-sm text-gray-600 hover:text-blue-600 py-1">
                        {it.label}
                      </a>
                    ))}
                  </div>
                </div>
              ))}
            </nav>
          </details>

          <nav className="hidden sm:flex sm:flex-col gap-4 sticky top-6 max-h-[calc(100vh-3rem)] overflow-y-auto pb-6">
            {toc.map((g) => (
              <div key={g.group}>
                <p className="text-[10px] font-bold uppercase tracking-wide text-gray-400 mb-1 px-2">{g.group}</p>
                <div className="flex flex-col">
                  {g.items.map((it) => (
                    <a key={it.href} href={it.href} className="text-sm text-gray-600 hover:text-blue-600 hover:bg-gray-100 rounded-lg px-2 py-1.5">
                      {it.label}
                    </a>
                  ))}
                </div>
              </div>
            ))}
          </nav>
        </aside>

        <div className="flex-1 min-w-0 flex flex-col gap-5">
          <Section id="giris" title="Roller ve Giriş" role="all" lede="Panelde iki rol vardır: Yönetici ve Personel (karşılama görevlisi). Yönetici her zaman panelin tamamına erişir. Personel'e ise hangi sayfaları görebileceği, hangilerinde ekleme/düzenleme/silme yapabileceği Kullanıcılar sayfasından tek tek verilir.">
            <List>
              <li>Giriş ekranında <b>Firma Kodu</b> + kullanıcı adı/e-posta + şifre istenir. Firma Kodu kayıttan sonra gelen hoş geldin e-postasında ve Genel Ayarlar&apos;da yazar.</li>
              <li>Şifrenizi ya da Firma Kodunuzu unuttuysanız giriş ekranındaki <b>Şifremi veya Firma Kodumu unuttum</b> bağlantısına e-postanızı yazın: Firma Kodunuz ve 1 saat geçerli bir yeni şifre linki gelir. Personelin şifresini Yönetici, Kullanıcılar sayfasından sıfırlar.</li>
              <li>Aynı e-posta veya telefonla ikinci kez kayıt olunamaz: kayıt ekranı yeni hesap açmak yerine mevcut hesabın Firma Kodunu ve şifre linkini kayıtlı e-postanıza gönderir.</li>
              <li>&quot;Beni Hatırla&quot; işaretlenmezse oturum kısa sürede kendiliğinden kapanır; işaretlenirse 30 gün açık kalır.</li>
              <li>5 hatalı şifre denemesinde hesap 15 dakika kilitlenir — Yönetici, Kullanıcılar sayfasından kilidi erken açabilir.</li>
              <li>Yönetici girişte doğrudan Sipariş Listesi&apos;ne, Personel ise erişebildiği ilk sayfaya yönlendirilir.</li>
              <li><b>Masaüstüne / ana ekrana ekleme:</b> Chrome&apos;da adres çubuğundaki <b>Yükle</b> simgesi ya da <b>⋮ › Yayınla, kaydet ve paylaş › Uygulamayı yükle</b>; Edge&apos;de <b>… › Uygulamalar › Bu siteyi uygulama olarak yükle</b>. Panel Elevire simgesiyle ayrı pencerede açılır. Telefonda Android Chrome&apos;da <b>⋮ › Ana ekrana ekle</b>, iPhone Safari&apos;de <b>Paylaş › Ana Ekrana Ekle</b>.</li>
              <li>Sol menü dört gruptan oluşur: en sık kullanılanlar <b>Operasyon</b>&apos;da (Siparişler, Ürünler, Depolama, Paylaşılan Stok), sonra <b>Cari</b> (Müşteriler, Tedarikçiler, Alış Faturaları), <b>Finans</b> (Kasa, Masraflar, Faturalar, Çalışanlar, Raporlar) ve <b>Satış &amp; Randevu</b> (Teklifler, Randevular, Takvim, Hizmetler). Personel yalnızca izni olan maddeleri görür.</li>
              <li>Yeni kayıt olduysanız işletme adınızı <b>Ayarlar › Genel Ayarlar › İşletme</b>&apos;den girin; girene kadar panelde bir hatırlatma görünür.</li>
            </List>
          </Section>

          <Section id="yeni-siparis" title="Yeni Sipariş" path="Ana sayfa ( / )" role="all" lede="Müşteri karşılandığında ilk açılan ekran. Plaka, müşteri bilgisi ve yapılan işlemler girilip kaydedilir — sipariş Beklemede statüsünde açılır, ödeme bilgisi daha sonra (Yönetici tarafından) girilir.">
            <List>
              <li><b>Plaka</b> varsayılan olarak zorunludur, otomatik büyük harfe çevrilir. Araca bağlı olmayan düz satışlar için Genel Ayarlar&apos;dan &quot;Araç Plakası Zorunlu&quot; kapatılabilir; o zaman plaka ya da müşteri adından biri yeterlidir.</li>
              <li><b>Plakasız satış</b> — araca bağlı olmayan satışta (ör. lastiği alıp giden müşteri) plaka alanının üstündeki &quot;Plakasız satış&quot; seçilir; plaka uydurmaya gerek kalmaz. Bu durumda müşteri adı zorunludur.</li>
              <li>Daha önce gelmiş bir aracın plakası yazılınca altında <b>kayıtlı araç</b> bilgisi çıkar (son müşteri, son ziyaret, depodaki lastik) ve müşteri alanı boşsa kendiliğinden dolar. Yazılan müşteri adı aracın son müşterisinden farklıysa uyarı verilir.</li>
              <li>Plaka bir kurumsal müşterinin <b>filo aracı</b>ysa müşteri alanı firmanın adıyla dolar. Kurumsal müşteride <b>Aracı Getiren</b> (şoför/çalışan) adı ve telefonu da girilebilir; daha önce yazılmış kişiler öneri olarak gelir.</li>
              <li>Müşterinin <b>kurumsal indirimi</b> varsa formda, Ödeme Al &amp; Kapat&apos;ta gelecek indirimli tutar gösterilir (satır fiyatları değişmez). Sipariş cariye yazılınca <b>cari limiti</b> aşılacaksa uyarı çıkar. Firma adı büyük/küçük harf farkıyla yazılsa da kayıtlı firmaya bağlanır, ikinci bir müşteri açılmaz.</li>
              <li>Müşteri adı yazılınca daha önce kaydedilmiş müşteriler önerilir, seçilince telefonu varsa otomatik dolar.</li>
              <li><b>Tarih</b> bugündür; girmeyi unuttuğunuz geçmiş bir günün siparişi için geriye alınabilir (ileri bir tarih seçilemez).</li>
              <li>Genel Ayarlar&apos;da &quot;Sipariş Numarasını Elle Gir&quot; açıksa <b>Sipariş No</b> alanı çıkar ve zorunludur; kapalıyken sistem #numara verir.</li>
              <li>Her satırda <b>Yapılan İşlem</b> seçilir/yazılır — mevcut bir hizmetle eşleşirse Tutar otomatik dolar. Eşleşmeyen bir isim girilirse otomatik yeni bir hizmet olarak kaydedilir.</li>
              <li><b>Lastik Satışı</b>&apos;nda ayrıca Tedarikçi → Stok Kodu → Üretim Haftası/Yılı sırasıyla seçilir; seçilen partinin Ebat/Marka/Model/Fiyat/Maliyeti otomatik dolar ve stoktan düşülür. Adet alanının yanındaki rozet partide kalan stoğu gösterir; stoktan fazla adet girilirse kayıt engellenir.</li>
              <li>Ürün Kataloğu&apos;ndaki <b>Sipariş</b> düğmesi bu ekranı o parti seçili olarak açar; sipariş detayındaki <b>Kopyala</b> ise aynı müşteri ve satırlarla, plakası boş yeni bir sipariş hazırlar (stok partisi bağlantısı kopyalanmaz, gerekirse yeniden seçilir).</li>
              <li>&quot;+ Satır Ekle&quot; ile aynı siparişe birden fazla işlem eklenir.</li>
              <li>Kaydet&apos;e basınca ekran sıfırlanır, sıradaki müşteriye hazır hale gelir.</li>
            </List>
          </Section>

          <Section id="siparis-listesi" title="Sipariş Listesi" path="Yönetici Paneli → Siparişler" role="staff" lede="Tüm siparişlerin, her işlem satırının kendi satırda göründüğü tam listesi. Arama, filtreleme, Excel içe/dışa aktarma ve toplu işlemler buradan yapılır.">
            <List>
              <li><b>Hızlı Ara</b> kutusu plaka/müşteri/tedarikçi/ebat içinde birden arar; &quot;Filtrele&quot; ile tarih, statü, müşteri, yapılan işlem, tedarikçi ve ödeme şekline göre daha isabetli filtre kurulur.</li>
              <li>Her sütun başlığına tıklayarak sıralanır; sütun görünürlüğü ve sayfa başına kayıt sayısı özelleştirilebilir.</li>
              <li>Bir siparişin detayından ya da düzenlemesinden listeye dönünce kaldığınız sayfa ve filtreler korunur; başka bir bölüme geçip gelirseniz liste baştan açılır.</li>
              <li><b>Cari</b> sütunu canlıdır — o müşterinin tüm geçmişine göre &quot;tamamen ödendi mi, ne kadar kaldı&quot; anlık hesaplanır.</li>
              <li>Checkbox&apos;larla birden fazla sipariş seçip <b>toplu ödeme şekli değiştirme</b> yapılabilir.</li>
              <li>&quot;Şablon İndir&quot; ile Excel şablonu alınır, doldurulup &quot;İçeri Aktar&quot; ile toplu sipariş yüklenir; aynı dosya tekrar yüklenirse mükerrer kayıt oluşmaz. Tarih Excel tarihi ya da &quot;12.11.2026&quot; gibi yazı olabilir; şablondaki örnek satır aktarılmaz.</li>
            </List>
            <SubHeading>Sipariş Detayı ve Düzelt</SubHeading>
            <List>
              <li>Bir siparişe girince tüm satırlar, toplam, notlar ve ödeme bilgisi görünür; <b>&quot;İş Emri Yazdır&quot;</b> ile firma logolu, imza/kaşe kutulu A4 çıktı alınır.</li>
              <li><b>&quot;Düzelt&quot;</b> ile satırlar (işlem, tutar, tedarikçi, stok bağlantısı, ödeme tipi) tam ekranda düzenlenir.</li>
              <li><b>Ödeme Notu</b> — fatura numarası gibi ödemeye ait bir bilgi, kapatırken ya da sonradan Düzelt ekranından kaydedilir.</li>
              <li>Tekliften oluşturulan siparişlerin notunda hangi tekliften geldiği yazar. Böyle bir sipariş silinirse teklif &quot;Kabul Edildi&quot; durumuna döner ve yeniden dönüştürülebilir.</li>
            </List>
          </Section>

          <Section id="odeme" title="Ödeme & Sipariş Kapatma" role="staff" lede="Beklemedeki bir sipariş &quot;Ödeme Al & Kapat&quot; ile kapatılır.">
            <List>
              <li>Ödeme Tipleri: Nakit, POS, Cari, Fatura Edildi., Garanti Hesap ve Mail Order (tedarikçi seçilerek) — Genel Ayarlar&apos;dan firmanıza özel başka tipler de eklenebilir.</li>
              <li><b>Parçalı ödeme</b> desteklenir — &quot;+ Ödeme Ekle&quot; ile tek siparişe birden fazla (tip, tutar) girilebilir.</li>
              <li>Girilen toplam sipariş tutarını aşarsa kayıt engellenir; azsa (indirim) uyarı verilir ama kayda izin verilir.</li>
              <li>Kapanmış bir siparişin ödeme kırılımı, &quot;Düzelt&quot; ekranındaki &quot;Ödemeler&quot; bölümünden sonradan da değiştirilebilir.</li>
            </List>
          </Section>

          <Section id="teklifler" title="Teklifler" path="Yönetici Paneli → Teklifler" role="staff" lede="Müşteriye sipariş öncesi fiyat teklifi hazırlanır, yazdırılır ya da WhatsApp ile gönderilir; müşteri kabul edince tek tıkla siparişe dönüştürülür. Teklif stok ayırmaz — stok ancak siparişe dönüştürülünce düşer.">
            <SubHeading>Teklif hazırlama</SubHeading>
            <List>
              <li>&quot;+ Yeni Teklif&quot; ile müşteri, telefon ve (opsiyonel) plaka girilir; satırlar Yeni Sipariş ekranındaki gibi işlem/tedarikçi/stok kodu/parti seçilerek eklenir.</li>
              <li>Fiyat <b>birim fiyat</b> olarak girilir, Tutar = Adet × Birim Fiyat kendiliğinden hesaplanır.</li>
              <li><b>KDV Dahil / KDV Hariç</b> ve <b>KDV oranı</b> (%20, %10, %1, %0) her teklif için ayrı seçilir; alt çubukta Ara Toplam, KDV ve Genel Toplam görünür. Katalogdan/partiden gelen fiyatlar KDV dahil kabul edilir, KDV hariç teklifte otomatik nete çevrilir.</li>
              <li><b>Geçerlilik</b> 7, 15 veya 30 gün düğmeleriyle ya da tarih seçilerek belirlenir (varsayılan 15 gün). Süresi geçen açık teklifler listede &quot;Süresi Doldu&quot; olarak görünür.</li>
              <li>Seçilen partide yeterli stok yoksa Adet yanındaki rozet turuncu olur; teklif yine kaydedilir.</li>
              <li>Teklif numarası otomatik verilir (T-0001 veya T-2026-0001 — Genel Ayarlar&apos;dan seçilir).</li>
            </List>
            <SubHeading>Gönderme ve takip</SubHeading>
            <List>
              <li><b>Yazdır / PDF</b> — firma logolu, kaşeli A4 &quot;Fiyat Teklifi&quot; çıktısı; yazdırma ekranında &quot;PDF olarak kaydet&quot; seçilerek dosya alınabilir.</li>
              <li><b>WhatsApp ile Gönder</b> — müşterinin numarasıyla WhatsApp açılır, teklifin özeti hazır yazılmış gelir. Taslak teklif bu düğmeyle gönderilince &quot;Gönderildi&quot; olarak işaretlenir.</li>
              <li>Durum düğmeleriyle teklif <b>Gönderildi / Kabul Edildi / Reddedildi</b> işaretlenir; reddedilen teklif &quot;Yeniden Aç&quot; ile tekrar açılabilir.</li>
              <li>Liste sekmeleri: Tümü, Açık, Süresi Doldu, Kabul, Siparişe Dönüştü, Red. Teklif no, müşteri, plaka veya telefonla aranır.</li>
            </List>
            <SubHeading>Siparişe dönüştürme</SubHeading>
            <List>
              <li><b>Siparişe Dönüştür</b> teklifteki satırlarla Beklemede bir sipariş açar, seçili partilerin stoğunu düşer ve sizi siparişe götürür; ödeme siparişten alınır.</li>
              <li>Teklifte plaka yoksa ve plaka zorunluysa, ya da Sipariş No elle giriliyorsa, dönüştürme penceresi bunları sorar. Stok artık yetmiyorsa pencere uyarır ve sipariş açılmaz.</li>
              <li>Siparişe dönüşen teklif kilitlenir — düzenlenemez, silinemez.</li>
            </List>
            <SubHeading>Yetkiler</SubHeading>
            <List>
              <li>Personel için Kullanıcılar sayfasında Teklifler satırından Görüntüle / Ekle / Düzenle / Sil / Siparişe Dönüştür ayrı ayrı verilir.</li>
              <li><b>Maliyet/Kâr Gör</b> izni olmayan kullanıcı teklif ekranında maliyet ve kârı hiç görmez. Maliyet ve kâr müşteriye giden çıktıda ve WhatsApp mesajında hiçbir zaman yer almaz.</li>
            </List>
          </Section>

          <Section id="arac-karti" title="Araç Kartı" path="Plakaya tıklayınca" role="staff" lede="Bir aracın siparişleri, depodaki lastikleri ve randevuları tek ekranda. Sipariş Listesi, sipariş detayı, Depolama ve Randevular'daki plakaya tıklanınca açılır (Siparişler görüntüleme izni gerekir).">
            <List>
              <li>Üstte toplam harcama, son ziyaret ve depodaki lastik sayısı; altta tüm işlemler tarih sırasıyla tek zaman çizelgesinde.</li>
              <li>&quot;+ Bu Araç İçin Sipariş&quot; sipariş formunu plaka dolu açar.</li>
              <li>Araç kartı bu özellik açıldıktan sonra girilen kayıtlarla dolar; daha eski kayıtlar karta eklenmez. Yalnızca gerçek plaka biçimine uyan plakalar (ör. 34 ABC 123) araç olarak takip edilir — &quot;11&quot;, &quot;X&quot; gibi girişler sipariş olarak kaydedilir ama bir araca bağlanmaz.</li>
              <li>Bir araçta birden fazla farklı müşteri adı geçiyorsa kartta belirtilir (araç el değiştirmiş ya da yanlış girilmiş olabilir).</li>
              <li>Araç bir kurumsal müşteriye bağlıysa kartın üstünde <b>Filo aracı</b> rozeti ve firma sayfasına bağlantı görünür.</li>
            </List>
          </Section>

          <Section id="urunler" title="Ürün Kataloğu" path="Ürünler" role="staff" lede="Stoktaki lastik/jant/aksesuar partilerinin takip edildiği yer. Aynı ürün kodu farklı üretim haftası/tedarikçiyle birden fazla &quot;parti&quot;ye ayrılabilir; liste kod bazında gruplanır, partiler açılıp kapanır.">
            <SubHeading>Temel kullanım</SubHeading>
            <List>
              <li>Parti satırındaki Alış/Satış Fiyatı <b>o partideki tüm girişlerin ortalamasıdır</b>. Kodun özet satırındaki ortalama ise yalnızca <b>stokta kalan</b> partilerden hesaplanır — tükenmiş ucuz bir parti, elinizdeki stoğun maliyetini düşük göstermez. Bir kodun tüm partileri tükenmişse son bilinen fiyat için tüm girişlerin ortalaması gösterilir.</li>
              <li>Üstteki <b>stok özeti</b> kartları toplam stoğu, mevsimlere göre dağılımı ve stoğu biten kod sayısını gösterir; bir karta tıklanınca liste o mevsime ya da stoğu bitenlere süzülür.</li>
              <li><b>Min. Stok</b> eşiği girilen kodlarda stok rozeti eşiğe inince turuncu, tükenince kırmızı olur.</li>
              <li>Her satırdaki <b>Sipariş</b> düğmesi, o partiyle doldurulmuş Yeni Sipariş ekranını açar.</li>
              <li>Stok iki yoldan girer: buradan elle (sayım, faturasız giriş) ya da <b>Alış Faturaları</b>&apos;ndan — fatura satırında ürün seçilince miktar o partiye eklenir, alış fiyatı KDV dahil birim maliyet olarak yazılır.</li>
              <li>Stoğu biten bir parti listeden otomatik kalkar, geçmişi &quot;Malzeme Hareketleri&quot; sekmesinde kalır.</li>
              <li>&quot;Stok Girişi&quot; ile mevcut bir partiye miktar eklenir; kod+hafta/yıl+tedarikçi eşleşmezse yeni parti açılır.</li>
              <li>Bir partiyi başka bir partiyle aynı kimliğe getirirseniz iki satır otomatik <b>birleştirilir</b>.</li>
            </List>
            <SubHeading>Toplu Fiyat Güncelle</SubHeading>
            <List>
              <li>Üstteki <b>&quot;Toplu Fiyat Güncelle&quot;</b> ile (mobilde İşlemler menüsünde) satış fiyatlarına tek seferde zam ya da indirim yapılır: yüzde veya sabit TL, istenirse yukarı yuvarlama.</li>
              <li>Kapsam, listede o an seçili arama ve filtrelerdir. Kaydetmeden önce kaç ürünün etkileneceği ve örnek eski → yeni fiyatlar gösterilir.</li>
              <li>Alış fiyatları, geçmiş siparişler ve teklifler değişmez.</li>
            </List>
            <SubHeading>Ürün ekleme kolaylıkları</SubHeading>
            <List>
              <li><b>Ürün Kodu</b> — &quot;+ Yeni Ürün&quot;de var olan bir kodu yazıp alandan çıkınca bilinen bilgiler dolar. Satırdaki &quot;Stok Girişi&quot; ise formu o kodun son partisinden (fiyatlar dahil) doldurur; stoğu bitmiş kodlarda da çalışır.</li>
              <li><b>Barkod</b> — daha önce aynı barkodla kaydettiğiniz bir ürünse, barkodu girip alandan çıkınca Marka/Ebat/Mevsim/Tedarikçi otomatik dolar.</li>
              <li><b>Kopyala</b> — listedeki bir partiye tıklayarak benzer bir ürünü, sadece kod/barkodu değiştirerek hızlıca ekleyebilirsiniz.</li>
              <li><b>Ürün Tipi</b> (Lastik/Jant/İkinci El Lastik/İkinci El Jant/Aksesuar) seçimine göre form kendini uyarlar — İkinci El Lastik&apos;te Diş Derinliği girilir, ondan <b>Kondisyon</b> (Çok İyi / İyi) otomatik hesaplanır.</li>
              <li>Ebat&apos;ı Kesit/Profil/Jant Çapı olarak ayrı ayrı da girebilirsiniz, otomatik &quot;225/45R17&quot; biçiminde birleşir.</li>
              <li>Formu doldururken altında <b>canlı bir önizleme</b> kartı, ürünün listede nasıl görüneceğini gösterir.</li>
              <li>&quot;Sütunlar&quot; menüsünden Ürün Tipi/Barkod/Kondisyon gibi ek sütunlar tabloya eklenebilir.</li>
            </List>
            <SubHeading>Excel ile toplu işlem</SubHeading>
            <List>
              <li>&quot;Şablon İndir&quot; ile alınan dosyada geçerli değerleri (ör. Mevsim seçenekleri) listeleyen ayrı bir referans sayfası bulunur.</li>
              <li>Dosya yüklenirken tanınmayan bir değer (ör. Mevsim yazım hatası, &quot;00/26&quot; gibi anlaşılamayan üretim haftası) varsa, kaydetmeden önce uyarı gösterilir.</li>
              <li>Kendi dosyanız da olur: sütunlar başlık adından tanınır (Ürün Kodu/Stok Kodu, Stok/Adet, Fiyat…), üstte başlık satırı olabilir, fiyatlar &quot;3.648&quot; ya da &quot;3.040,50 TL&quot; gibi yazılabilir. Şablondaki örnek satırı silmeseniz de aktarılmaz.</li>
              <li>Dışa Aktar dosyasında <b>Konum</b> sütunu da vardır; dosyayı düzenleyip aynen geri yükleyebilirsiniz, farklı konumdaki partiler ayrı kalır.</li>
            </List>
          </Section>

          <Section id="depolama" title="Depolama" role="staff" lede="Mevsimlik lastik depolama takibi — hangi müşterinin lastiği hangi depo numarasında, ne zamandan beri duruyor.">
            <List>
              <li>Yeni kayıt açılırken Depo No boş bırakılırsa boştaki en küçük numara otomatik atanır.</li>
              <li>&quot;Teslim Et&quot; ile kayıt kapatılır, depo numarası tekrar kullanılabilir hale gelir. İsterseniz açıklama yazabilirsiniz (ör. &quot;Mehmet Bey&apos;e teslim edildi&quot;); &quot;Teslim Edilenler&quot; listesinde, araç geçmişinde ve bu listenin Excel&apos;inde görünür, sonradan &quot;Düzenle&quot; ile değiştirilebilir.</li>
              <li><b>Siparişten depoya alma</b> — lastik satılan araçtan çıkan lastikler için sipariş kaydedilince çıkan &quot;Çıkan lastikleri depoya al&quot; ya da sipariş detayındaki &quot;Depoya Al&quot; kullanılır. Plaka, müşteri, telefon, adet, ebat (satılan lastiğin yalnızca ölçüsü, ör. 235/50R19 — endeks ve model gelmez) ve mevsim (satılan lastiğin tersi) dolu gelir; marka ve diş derinliğini yazıp kaydedin, etiket yazdırılır. Aracın depoda lastiği varsa müşterinin geri alıp almadığı sorulur; alıyorsa Değişim Yap işler. Depolama ücreti alıyorsanız siparişe hizmet satırı olarak ekleyin.</li>
              <li><b>Teslimi Geri Al</b> — yanlışlıkla teslim edilen kayıt &quot;Teslim Edilenler&quot; listesinden yeniden depoya alınır, teslim tarihi ve açıklaması silinir. Depo numarası bu arada dolduysa kayda boştaki en küçük numara verilir; etiketi yeniden yazdırın. Aracın aynı mevsimde aktif kaydı varsa geri alınamaz.</li>
              <li>Ayarlanabilir bir süreden (varsayılan 6 ay) uzun süredir teslim edilmemiş kayıtlar &quot;gecikmiş&quot; filtresiyle ayrıca listelenebilir.</li>
              <li>İkiye bölünmüş A5 etiket yazdırılabilir (biri lastik çantasına, biri müşteriye).</li>
              <li>Excel ile toplu kayıt girişi/dışa aktarma desteklenir. Dışa aktarılan dosya düzenlenip aynen geri yüklenebilir: Depo No ve plakası tutan kayıt güncellenir, yeni satırlar yeni kayıt olur.</li>
            </List>
          </Section>

          <Section id="paylasilan-stok" title="Paylaşılan Stok" role="staff" lede="Aradığınız ebat kendi stoğunuzda yoksa, aynı ağdaki ve bu özelliği açmış diğer firmaların stok özetini görebilirsiniz — karşılıklı, isteğe bağlı bir özelliktir.">
            <List>
              <li>Yalnızca siz de <b>Ayarlar</b>&apos;dan bu özelliği açtıysanız, başka firmaların stoğu görünür (karşılıklılık şarttır).</li>
              <li>Yalnızca ürün kodu, marka, model, ebat, mevsim, üretim haftası/yılı ve adet paylaşılır — fiyat ve tedarikçi asla görünmez. Aynı ürün kodu tek satırda, her firmanın stoğu kendi sütununda gösterilir.</li>
              <li>Eşleşme fiyat değil, &quot;kimde bu ebat var&quot; sorusuna hızlı bir teyit içindir; alışveriş yine kendi aranızda, panel dışında yürütülür.</li>
            </List>
          </Section>

          <Section id="musteriler" title="Müşteriler & Cari" role="staff" lede="Müşteri dizini ve borç/alacak (Cari) takibi. Yeni bir sipariş yeni bir müşteri adıyla girildiğinde dizine otomatik eklenir.">
            <SubHeading>Cari nasıl işler</SubHeading>
            <List>
              <li>Bir sipariş &quot;Cari&quot; ödeme tipiyle kapatılırsa, o tutar otomatik olarak müşterinin borcuna yazılır.</li>
              <li>Müşteri sayfasındaki &quot;Cari Hareketleri&quot; modalından <b>Tahsilat Al</b> veya <b>Borç Ekle</b> ile elle kayıt girilebilir; bir tahsilat isterseniz bir kasaya da bağlanabilir.</li>
              <li><b>Cari Limiti</b> — müşteri formunda isteğe bağlı bir limit girilebilir. Borç bu limiti geçecekse sipariş formunda, Ödeme Al &amp; Kapat ve Düzelt ekranında uyarı çıkar; kayıt engellenmez. Limiti aşmış müşteriler listede &quot;Limit aşıldı&quot; rozetiyle görünür. Cari limiti ve kurumsal indirimi yalnızca <b>Cari Bakiye Yönetimi</b> izni olanlar değiştirebilir.</li>
              <li><b>Aylık Ekstre</b> — Cari Hareketleri penceresindeki &quot;Aylık Ekstre&quot; (kurumsal müşteride firma sayfasındaki &quot;Ekstre&quot;) seçilen ayın devreden bakiyesini, borç ve tahsilatlarını, ay sonu bakiyesini ve araç bazında tamamlanan işleri gösterir (araç özetine nakitle ödenen işler de girer, bekleyen siparişler girmez; henüz gelmemiş bir ay seçilemez). Yazdırılabilir/PDF olarak kaydedilebilir, Excel&apos;e indirilebilir ya da özeti WhatsApp ile gönderilebilir.</li>
              <li>Tahsilatlar en eski borçtan başlayarak otomatik düşülür — bir siparişin &quot;ödendi&quot; sayılması için o siparişe özel bir tahsilat girmeniz gerekmez.</li>
              <li>Üstte <b>Toplam Borç/Alacak</b> özeti; &quot;Borç/Alacak Listesini İndir&quot; ile en yüksek borçtan başlayarak Excel&apos;e aktarılabilir.</li>
            </List>
            <SubHeading>Ödeme günü ve hatırlatma</SubHeading>
            <List>
              <li>Müşteri &quot;ayın 10&apos;unda öderim&quot; dediyse müşteri adına tıklayıp açılan sayfadaki <b>Ödeme Günü</b> kartından tarihi girin; tutar (girilmezse tüm bakiye beklenir) ve kısa bir not isteğe bağlıdır. Müşteri başına tek ödeme günü tutulur; Düzenle ile değiştirilir, Kaldır ile silinir. Ödeme gününü müşteri düzenleme ya da Cari Bakiye Yönetimi izni olan personel girebilir.</li>
              <li>O günün sabahı (08:00–09:00 arası) Müşteriler&apos;i görme izni olan kullanıcılara &quot;Bugün ödeme günü: &lt;Müşteri&gt; — ₺X bekleniyor&quot; bildirimi gelir — üst çubuktaki zilde görünür; bu karttaki <b>Ödeme hatırlatmaları</b> anahtarını açarsanız tarayıcı bildirimi olarak da gelir (her cihazda ayrı açılır; Randevu ve Destek bildirimleriyle aynı ayardır).</li>
              <li>Ayrıca Müşteriler listesindeki <b>Bugün ödeme günü</b> ve <b>Geciken ödemeler</b> düğmeleriyle o müşteriler süzülür; satırlarda &quot;Bugün ödeme günü&quot; / &quot;Ödeme gecikti&quot; rozeti görünür, ödeme günü bugün olan satır renkli gösterilir.</li>
              <li>Müşterinin borcu kapanınca (bakiye 0) ödeme yapılmış sayılır: hatırlatma gitmez, listede sayılmaz; ödeme günü geldiğinde kendiliğinden kaldırılır. Kısmi ödeme yapılırsa beklenen tutar kalan borcu geçmez.</li>
              <li><b>WhatsApp ile hatırlat</b> — firma adınız ve tutarla hazır, nazik bir mesajla WhatsApp&apos;ı açar; mesajı siz gönderirsiniz, müşteriye otomatik mesaj gitmez.</li>
            </List>
            <SubHeading>Müşteri listesini Excel&apos;den aktarmak</SubHeading>
            <List>
              <li><b>Şablon İndir</b> ile gelen dosyayı doldurup <b>İçeri Aktar</b>&apos;a yükleyin. Yalnızca Müşteri Adı zorunludur; telefon, kurumsal, vergi no, vergi dairesi, yetkili, e-posta, adres, il ve ilçe isteğe bağlıdır. Kendi dosyanız da olur, sütunlar başlık adından tanınır (bir seferde en fazla 2.000 müşteri).</li>
              <li>Aynı adla kayıtlı müşteri varsa (büyük/küçük harf ve boşluk farkı önemsiz) ikinci kayıt açılmaz, yalnızca boş alanları dolar; dolu bilgiler değişmez. Hatalı bir satır varsa hiçbir müşteri aktarılmaz, hangi satırda ne olduğu gösterilir.</li>
              <li>Yeni gelen müşterilerin cari hareketi olmadığı için bireyseller <b>Perakende</b>, kurumsal olanlar <b>Kurumsal</b> sekmesinde görünür. Borç/alacak aktarılmaz; eski borcu &quot;Borç Ekle&quot; ile girin.</li>
            </List>
            <SubHeading>Müşteri adını değiştirmek</SubHeading>
            <List>
              <li>Müşterinin adı düzenlendiğinde o isimle girilmiş geçmiş siparişler, randevular ve depo kayıtları da yeni isme taşınır, cari geçmişi aynı müşteride kalır. Aynı isimde başka bir müşteri zaten varsa değişiklik engellenir.</li>
            </List>
          </Section>

          <Section id="kurumsal" title="Kurumsal Müşteri & Filo" path="Müşteriler → Kurumsal" role="staff" lede="Filo, galeri, kurum gibi kurumsal müşteriler için firma sayfası ve araç listesi. Kurumsal müşteri ayrı bir kayıt değildir — mevcut müşteri Düzenle'den &quot;Kurumsal müşteri&quot; olarak işaretlenir, cari hesabı olduğu gibi kalır.">
            <List>
              <li>Kurumsal müşteriler Müşteriler sayfasında kendi sekmesinde listelenir; adına tıklanınca <b>firma sayfası</b> açılır: yetkili kişi, vergi no, bu ayın toplamı, cari bakiye, araçlar ve siparişler.</li>
              <li><b>+ Araç Ekle</b> ile firmanın araçları eklenir: plakaları yazabilir ya da firmanın geçmiş siparişlerinde geçen plakalardan seçebilirsiniz. Eski siparişler değiştirilmez; öneri yalnızca kolaylık içindir.</li>
              <li>Araçlar listesinde her aracın son servisi, sipariş sayısı, toplam harcaması ve depodaki lastiği görünür. Bu rakamlar firmanın adıyla girilmiş siparişlerden hesaplanır.</li>
              <li>Bir araç tek bir firmaya bağlı olabilir. Başka firmadaki bir aracı eklemek isterseniz taşımak için onay istenir. &quot;Çıkar&quot; aracı firmadan ayırır, geçmişini silmez.</li>
              <li>Galeri/bayi gibi her seferinde başka araç getiren müşterileri de kurumsal işaretleyebilirsiniz; bunlar için araç eklemeniz gerekmez (o araçlar galerinin değil, sahiplerinindir).</li>
              <li><b>Kurumsal indirim</b> — müşteri formunda bir indirim oranı (%) girilebilir. Ödeme Al &amp; Kapat&apos;ta tutar bu oranla indirimli gelir; &quot;İndirimsiz al&quot; ile tam tutara dönülebilir. Fark siparişte &quot;İndirim&quot; olarak görünür, cariye indirimli tutar yazılır.</li>
              <li><b>Toplu Mevsim Değişimi</b> — firma sayfasından, depoda lastiği olan araçlar tek seferde değiştirilir: depodaki kayıt teslim edilmiş sayılır, araçtan çıkan lastik aynı depo numarasına kaydedilir. Çıkan lastiğin bilgileri depodakinden dolar ve mevsim tersine çevrilir; farklıysa satırda düzeltilir. İsterseniz &quot;Her araç için sipariş aç&quot; ile seçtiğiniz hizmet ve tutarla her araca bir sipariş açılır (Beklemede). Yeni depo etiketleri Depolama ekranından yazdırılır.</li>
              <li>Toplu değişimde <b>İşlem Tarihi</b> geçmiş bir gün olabilir, ileri bir tarih olamaz; sipariş açıldıysa siparişler de o güne yazılır. &quot;Sipariş Numarasını Elle Gir&quot; açıksa her satıra sipariş numarası girilmelidir. Tek seferde en fazla 100 araç değiştirilir; satırlardan biri hatalıysa hiçbiri kaydedilmez. Bu işlem için Depolama düzenleme izni gerekir.</li>
              <li>Aracı getiren kişi sipariş detayında görünür, Düzelt ile değiştirilebilir ve İş Emri çıktısında yer alır.</li>
              <li>Firmaya bağlı araç varken kurumsal işareti kaldırılamaz; önce araçları çıkarın.</li>
              <li>Araç ekleme/çıkarma için Müşteriler düzenleme izni gerekir; tutarlar Siparişler görüntüleme izni olanlara görünür.</li>
            </List>
          </Section>

          <Section id="tedarikciler" title="Tedarikçiler & Alış Faturaları" path="Tedarikçiler · Alış Faturaları" role="staff" lede="Distribütörlere borcunuzu takip edin: alış faturası girince lastikler stoğa işlenir, borç tedarikçinin carisine yazılır; ödedikçe en eski faturadan düşer. Tedarikçi dizini ayrıca Sipariş ve Ürün ekranlarındaki Tedarikçi alanlarını besler.">
            <List>
              <li><b>Tedarikçi kartı</b> — VKN/TCKN, vergi dairesi, IBAN, yetkili ve <b>vade (gün)</b>. Vade girilirse yeni faturanın vadesi fatura tarihine bu kadar gün eklenerek önerilir.</li>
              <li><b>Açılış bakiyesi</b> — Elevire&apos;yi kullanmaya başladığınız gün tedarikçiye borcunuz (ya da verdiğiniz avans). Cari bu tarihten başlar.</li>
              <li><b>Alış faturası (kalemli)</b> — ürün seçilen satır o ürünün stoğuna eklenir; alış fiyatı KDV dahil birim maliyet olarak yazılır (sipariş tutarları KDV dahil olduğundan kâr doğru çıkar). Ürünsüz satır (nakliye, sarf malzeme) seçtiğiniz kategoriyle <b>Masraflar</b>&apos;a düşer.</li>
              <li><b>Alış faturası (hızlı)</b> — kalem girmeden toplam + KDV; tamamı masraf olur (yakıt, kira faturası gibi).</li>
              <li>Satılan lastiğin maliyeti raporda zaten siparişten gider sayıldığı için faturanın stok satırları ayrıca masraf yazılmaz; çift sayım olmaz.</li>
              <li><b>Ödeme Yap</b> — tedarikçi kartından; ödeme en eski açık faturadan başlayarak düşer, fazlası avans kalır. Nakit ödeme seçilen kasadan çıkar ve Kasa&apos;da &quot;Tedarikçi Ödemesi&quot; olarak görünür. Faturayı girerken &quot;Şimdi ödendi&quot; seçilirse ödeme o faturayı kapatır.</li>
              <li><b>Mail Order</b> — siparişte ya da müşteri carisinde &quot;&lt;Tedarikçi&gt; Mail Order&quot; ile alınan tahsilat, para o tedarikçiye gittiği için onun carisine kendiliğinden ödeme olarak düşer (cari başlangıcından itibaren). Tedarikçinin adını değiştirirseniz eski adla alınmış Mail Order&apos;lar eşleşmez.</li>
              <li><b>Vade hatırlatması</b> — bir faturanın vadesi bugünse ve hâlâ ödenmemiş kalanı varsa, sabah Tedarikçiler&apos;i görme izni olan kullanıcılara &quot;Bugün vadesi gelen ödeme&quot; bildirimi gelir (zilde; tarayıcı bildirimi açıksa o cihaza da) (varsa vadesi geçmiş kalan da yazılır).</li>
              <li>Fatura düzenlenemez; hatalıysa silip yeniden girin. Silmek stoğu, masrafı ve borcu geri alır; o faturayla gelen ürün satılmışsa (stok yetmiyorsa) silinemez.</li>
              <li>Personel için izinler: Tedarikçiler (görüntüle/ekle/düzenle/sil, <b>Cari Bakiye Yönetimi</b> = ödeme ve açılış bakiyesi) ve Alış Faturaları (görüntüle/ekle/sil). Şimdilik yalnızca TL faturalar girilir.</li>
            </List>
          </Section>

          <Section id="randevular" title="Online Randevu" role="staff" lede="Müşterilerinizin kendi kendine randevu alabileceği herkese açık bir form + bunu onaylayıp siparişe çevirdiğiniz yönetim ekranı.">
            <List>
              <li>Herkese açık form kendi bağlantınızdan (web sitenize link, buton veya gömülü widget olarak) açılır; müşteri hizmet + tarih + saat seçip bilgilerini girer.</li>
              <li>Müsait saatler, o hizmetin süresine ve aynı anda kaç randevu alabileceğinize göre gerçek zamanlı hesaplanır — dolu bir saat asla önerilmez.</li>
              <li>Talepler isterseniz otomatik onaylanır, isterseniz (önerilen) önce <b>Randevular</b> sayfanızda &quot;Onayla/Reddet&quot; bekler.</li>
              <li>Onaylanan bir randevu tek tıkla <b>&quot;Siparişe Dönüştür&quot;</b> ile Yeni Sipariş akışındaki bir siparişe çevrilir.</li>
              <li>Yeni talep geldiğinde zilde bildirim görünür (isterseniz tarayıcı bildirimi de alırsınız); randevu olan günlerin sabahı o günün randevu özeti gelir. Onaylanan randevularda müşteriye otomatik WhatsApp bildirimi gönderilebilir (kendi WhatsApp Business hesabınızı bağlamanız gerekir).</li>
              <li>Formun görünümü &quot;Randevu Görünümü&quot; sayfasından, kendi web sitenizin diline uyacak şekilde özelleştirilebilir.</li>
              <li>Randevular sayfasına yalnızca bu formdan gelen talepler düşer. Telefonla alınan randevuyu <b>Takvim</b>&apos;e not olarak girin. Personel için izinler: görüntüle, onayla, sil; Siparişe Dönüştür için ayrıca Siparişler düzenleme izni gerekir.</li>
            </List>
          </Section>

          <Section id="takvim" title="Takvim" path="Takvim" role="staff" lede="Aylık işletme takvimi — randevular kendiliğinden görünür, üstüne belirli bir güne bağlı hatırlatma/not eklenebilir.">
            <List>
              <li>Ay görünümünde oklarla ay değiştirilir, &quot;Bugün&quot; ile bugüne dönülür.</li>
              <li>O aya düşen randevular günlerin altında salt-okunur olarak görünür; randevunun kendisi Randevular sayfasından yönetilir.</li>
              <li>Bir güne tıklanınca başlık ve ayrıntıyla <b>not</b> eklenir; notlar sonradan düzenlenip silinebilir.</li>
              <li>Personel için Kullanıcılar sayfasındaki Takvim satırından ayrıca izin verilir.</li>
            </List>
          </Section>

          <Section id="hizmetler" title="Hizmetler & Fiyatlar" role="staff" lede="Yapılan işlemlerin (Lastik Değişimi, Rot Balans, Lastik Satışı vb.) listesi ve varsayılan fiyatları. Fiyat opsiyoneldir — fiyatsız bırakılan hizmetlerde Sipariş ekranında tutar elle girilir. Bir hizmet &quot;randevuya açık&quot; işaretlenirse Online Randevu formunda seçilebilir hale gelir." />

          <Section id="masraflar" title="Masraflar" role="admin" lede="Kira, elektrik, personel gibi sipariş dışı günlük işletme giderlerinin takibi — Raporlar'daki kâr hesabına Ciro ve Maliyet'ten sonra üçüncü kalem olarak girer.">
            <List>
              <li>Sipariş ekranındaki gibi tek formda birden fazla masraf satırı girilip birlikte kaydedilir.</li>
              <li><b>Sabit Giderler</b> — kira gibi her ay tekrar eden giderler için ayrı bir şablon listesi; &quot;Sabit Giderleri Ekle&quot; o ay için henüz girilmemiş şablonları forma hazır satır olarak doldurur, siz onaylayıp kaydedersiniz.</li>
              <li>Ay/yıl seçiciyle geçmiş aylar görüntülenir, ödeme şekline göre kırılım gösterilir.</li>
              <li>Alış faturasının stok dışı kalemleri (nakliye, sarf malzeme) ve hızlı girilen faturalar burada <b>Alış faturası</b> etiketiyle görünür. Bu satırlar buradan düzenlenmez/silinmez; fatura silinince birlikte gider. Faturanın lastik satırları masraf olmaz (maliyeti satışta sayılır).</li>
            </List>
          </Section>

          <Section id="calisanlar" title="Çalışanlar" path="Çalışanlar" role="admin" lede="Çalışanlarınızın maaş, prim, ödeme ve avans takibi. Her çalışanın bir hesabı vardır: maaş ve prim borç yazar, ödeme bu borcu kapatır, fazla ödenen avans olarak kalır ve sonraki maaştan düşer.">
            <List>
              <li><b>Yeni Çalışan</b> — yalnızca ad soyad zorunlu. TC kimlik no ve IBAN girilirse doğruluğu kontrol edilir; IBAN detayda kopyalanabilir.</li>
              <li><b>Sabit maaş</b> — çalışanın kaydına aylık sabit maaş ve ödeme günü girilir. Listedeki <b>Bu Ayın Maaşlarını Ekle</b> o ayın maaşlarını tek seferde yazar: önce liste açılır, tutarları değiştirebilir (eksik gün, kesinti) ya da birini çıkarabilirsiniz. Aynı ay iki kez eklenemez. Maaş ayın son günü hak edilmiş, sonraki ayın ödeme gününde ödenecek sayılır.</li>
              <li><b>Maaş / Prim Ekle</b> — sabit olmayan maaş ya da prim elle girilir: hakediş tarihi ve ödeneceği tarih seçilir.</li>
              <li><b>Ödeme / Avans Ver</b> — ödeme şekli ve kasa seçilir; Kasa ekranına &quot;Personel Ödemesi&quot; olarak düşer. Borçtan fazla ödenirse fazlası avans olarak görünür.</li>
              <li>Ödemeler en eski maaş/primden başlayarak düşülür. Vadesi geçmiş kalan <b>Gecikmiş</b>, gelmemiş kalan <b>Ödenecek</b> olarak gösterilir.</li>
              <li>Hatalı bir kayıt Hareketler sekmesinden silinip yeniden girilir. Kayıtları olan çalışan silinmez; ayrılan çalışan <b>Arşivle</b>nir (bakiyesi kapanmamışsa uyarı çıkar). Arşivdekiler listesinden sonradan ödeme girilebilir.</li>
              <li>Raporlar&apos;da personel gideri masrafa eklenir. Genel Ayarlar&apos;daki <b>Maaşı Hakediş Tarihinde Gider Say</b> açıksa (varsayılan) maaş hak edildiği ayın gideri, kapalıysa ödeme yapıldığı günün gideri sayılır.</li>
              <li>Maaşı Çalışanlar&apos;dan giriyorsanız Masraflar&apos;a ayrıca yazmayın; raporda iki kez gider sayılır. Masraflar&apos;da maaş kategorisiyle kayıt girilince uyarı gösterilir. Sabit Giderler&apos;de maaş şablonu varsa onu da Pasif Yap&apos;ın; yoksa &quot;Sabit Giderleri Ekle&quot; maaşı her ay yeniden Masraflar&apos;a yazar.</li>
              <li>Çalışanlar yalnızca Yönetici&apos;ye açıktır; personele verilemez. Personel Kasa, Masraflar ve Raporlar&apos;da maaş ödemelerini ve maaş masraflarını kişi adı olmadan &quot;Personel gideri / Personel ödemesi&quot; olarak görür; tutarlar aynıdır, bu satırları değiştiremez.</li>
            </List>
          </Section>

          <Section id="kasa" title="Kasa" role="staff" lede="Fiziksel nakit kasa(lar)ınızın kronolojik defteri — nakit sipariş tahsilatları, nakit masraflar, Cari'den nakit tahsilatlar, personel ve tedarikçi ödemeleri ve elle girilen serbest hareketler tek bir listede, canlı bakiye ile birleşir.">
            <List>
              <li>Birden fazla fiziksel kasa tanımlanabilir; her hareketin hangi kasaya ait olduğu izlenir.</li>
              <li>Bir kasa, Nakit dışı bir ödeme tipine (ör. &quot;Garanti Hesap&quot;) bağlanabilir — o tipteki her işlem otomatik o kasaya sayılır.</li>
              <li>Kasalar arası para transferi tek işlemle, dengeli iki satır olarak kaydedilir.</li>
              <li>Döviz tutan bir kasa açılabilir (USD/EUR/GBP); güncel kur elle girilir, TL karşılığı canlı hesaplanır.</li>
              <li>Tedarikçiye yapılan ödeme &quot;Tedarikçi Ödemesi&quot; olarak düşer, tıklanınca tedarikçi kartı açılır. Alış faturası kasaya dokunmaz (ödenmemiş borçtur); para ödeme girilince çıkar. Mail Order tahsilatı da kasaya girmez — para tedarikçiye gider.</li>
            </List>
          </Section>

          <Section id="raporlar" title="Raporlar" role="staff" lede="Ay/yıl bazında Ciro, Maliyet, Masraf ve Kâr grafiği; ödeme tipine göre gelir kırılımı; en çok verilen hizmetler; günlük/haftalık/aylık periyot tablosu.">
            <List>
              <li>Tüm rakamlar hizmetin <b>girildiği</b> tarihe göredir (ödemenin alındığı tarihe göre değil).</li>
              <li>Tutarlar KDV dahildir: ciro KDV dahil satış, maliyet KDV dahil alış fiyatıdır. Alış faturasının yalnızca stok dışı kalemleri Masraf&apos;a eklenir; lastiğin maliyeti satıldığı ay sayılır.</li>
              <li>Henüz masrafa dönüştürülmemiş aktif sabit gider varsa, o ayın kârının gerçekte daha düşük olabileceğini hatırlatan bir rozet gösterilir.</li>
              <li>&quot;Kasa (Nakit) — Tüm Zamanlar&quot; kartı, ay filtresinden bağımsız, açılıştan bugüne toplam nakit durumunu özetler.</li>
              <li><b>Yıllık Özet</b> sekmesi her ay için Gelir (Ciro − Maliyet), Gider (Masraf) ve Kâr/Zarar gösterir. Kaydedilmemiş aylarda rakamlar sistemden önerilir; Yönetici &quot;Kaydet&quot;e bastığında o ayın rakamı sabitlenir, sonradan veriler değişse de kayıtlı hâli kalır.</li>
              <li>Sistemi kullanmaya başlamadan önceki aylar için Yönetici <b>Ciro ve Maliyet</b>&apos;i de elle girebilir; Gelir bunlardan kendiliğinden hesaplanır (isterseniz değiştirebilirsiniz). Elle girilmeyen aylar siparişlerden canlı hesaplanmaya devam eder. Elle girilen rakamlar yalnızca Yıllık Özet&apos;te görünür.</li>
            </List>
          </Section>

          {einvoice && (
            <Section id="efatura" title="e-Fatura / e-Arşiv" path="Sipariş detayı → Fatura · Faturalar · Ayarlar → e-Fatura" role="staff" lede="Tamamlanan siparişten tek tuşla resmi fatura kesilir. Fatura sizin Paraşüt hesabınızdan ve kontörünüzden kesilir; GİB'e gönderimi Paraşüt yapar. Ücretli ek modüldür ve yalnızca aylık/yıllık aboneliğiniz sürdükçe çalışır.">
              <SubHeading>Bağlantı (Yönetici, bir kez)</SubHeading>
              <List>
                <li>Önce <b>Paraşüt&apos;te</b>: şirket sahibi Ayarlar &gt; Kullanıcılar &gt; Düzenle&apos;den önce kendi kullanıcısına, sonra bağlantıyı kuracak kullanıcıya <b>Uygulama Entegrasyonları</b> yetkisini açar. Bu kullanıcının satış faturası yazma yetkisi de olmalıdır. Paraşüt bu yetkiyi varsayılan olarak kapalı getirir; kapalıysa bağlantı kurulsa bile fatura kesilemez.</li>
                <li>Sonra burada <b>Ayarlar → e-Fatura → Paraşüt&apos;e Bağlan</b>: Paraşüt giriş ekranı açılır, kendi Paraşüt kullanıcınızla girip <b>İzin Ver</b>&apos;e basarsınız. Şifreniz Elevire&apos;ye hiç gelmez. Paraşüt kullanıcınız birden çok firmaya erişiyorsa faturaların kesileceği firmayı seçersiniz.</li>
                <li><b>Bağlantıyı Test Et</b> yalnızca okur, hiçbir şey yazmaz. <b>Fatura Serisi</b> muhasebecinizin Elevire&apos;den kesilen faturaları ayırt etmesini sağlar; <b>Varsayılan KDV Oranı</b> hizmette ayrıca oran seçilmemişse kullanılır (Hizmetler → Faturada KDV Oranı).</li>
                <li>Paraşüt&apos;te erişimi durdurursanız ya da bağlantı uzun süre kullanılmazsa Ayarlar&apos;da &quot;Yeniden Bağlan&quot; çıkar.</li>
              </List>
              <SubHeading>Fatura kesme</SubHeading>
              <List>
                <li>Yalnızca <b>tamamlanmış</b> (Ödeme Al &amp; Kapat yapılmış) siparişe fatura kesilir; Cari ile kapatılan siparişler de buna dahildir. Sipariş detayındaki <b>Fatura</b> kartından &quot;Fatura Kes&quot; denir. Ödeme Al &amp; Kapat&apos;ta <b>&quot;Kapatınca fatura kes&quot;</b> işaretlenirse sipariş kapanınca pencere kendiliğinden açılır — fatura yine siz onaylayınca kesilir.</li>
                <li>Alıcı bilgileri müşteri kaydından gelir; eksikler pencerede tamamlanır ve müşteri kaydına da yazılır (Müşteri sayfası → Fatura Bilgileri). <b>Bireysel</b> müşteride TC kimlik no zorunludur; müşteri vermek istemezse &quot;TC vermek istemiyor&quot; seçilir. <b>Kurumsal</b> müşteride VKN, vergi dairesi ve adres gerekir.</li>
                <li>Alıcı e-Fatura mükellefiyse fatura <b>e-Fatura</b>, değilse <b>e-Arşiv</b> olarak kesilir; bunu sistem kendisi seçer. Tutarlar KDV dahildir, siparişteki indirim satırlara dağıtılır; faturanın toplamı müşterinin ödediğiyle kuruşu kuruşuna aynıdır.</li>
                <li>Kart sırayla &quot;Hazırlanıyor → GİB&apos;e gönderiliyor → Resmileşti&quot; gösterir. Sayfayı kapatsanız da işlem sürer, en geç ertesi sabah tamamlanır.</li>
                <li>Faturası olan siparişin satırları, tutarı ve ödemesi değiştirilemez, sipariş silinemez (plaka ve not değişebilir).</li>
              </List>
              <SubHeading>Sonrası</SubHeading>
              <List>
                <li><b>PDF Aç / İndir</b> faturayı Paraşüt&apos;ten alır. <b>WhatsApp</b> müşteriye hazır bir mesajla faturanın linkini gönderir; link 30 gün geçerlidir, fatura iptal edilirse çalışmaz.</li>
                <li>Hata olursa kartta sebebi yazar: bilgiyi düzeltip <b>Tekrar Dene</b>, ya da <b>Vazgeç</b> (sipariş yeniden faturalanabilir olur). <b>Faturalar</b> sayfasında tüm faturalar listelenir, hatalılar en üsttedir; hatalı faturayı oradan da <b>Tekrar Dene</b> ile yeniden gönderebilirsiniz.</li>
                <li><b>İptal:</b> e-Arşiv faturası kesildikten sonra 7 gün içinde karttan iptal edilebilir. e-Fatura&apos;nın iptali ve iadesi Paraşüt panelinden yapılır.</li>
                <li><b>Filo / kurumsal müşteri:</b> Cari Ekstre ekranındaki e-Fatura bölümünden <b>Bu Ayı Faturala</b> ile o ayın faturalanmamış tüm siparişleri tek faturada kesilir. Plakalar fatura notunda listelenir (her satırın plakası ve iş günü Paraşüt&apos;teki kayıtta görünür, resmi PDF&apos;te yalnızca işlem adı yazar). Hata olursa bu bölümdeki <b>Tekrar Dene</b> ile yeniden gönderilir.</li>
                <li>Personel için izinler Kullanıcılar sayfasından verilir: Faturalar görüntüle, fatura kes, iptal et. Bağlantı ayarları yalnızca Yönetici&apos;dedir.</li>
              </List>
            </Section>
          )}

          <Section id="kullanicilar" title="Kullanıcılar" role="admin" lede="Personel hesapları burada açılır ve her birinin hangi sayfalarda ne yapabileceği (görüntüle/ekle/düzenle/sil) tek tek belirlenir.">
            <List>
              <li>Yeni kullanıcı eklerken rol &quot;Personel&quot; seçilirse altında sayfa bazlı izin listesi çıkar — hiçbiri işaretlenmezse o kullanıcı sadece Yeni Sipariş ekranını görür.</li>
              <li>Kullanıcılar, Genel Ayarlar, Randevu Ayarları/Görünümü ve <b>Çalışanlar</b> (maaş bilgisi) yalnızca Yönetici&apos;ye açıktır; personele izin olarak verilemez.</li>
              <li>Satırdan rol değiştirme, şifre sıfırlama, kullanıcı adı yeniden adlandırma yapılabilir.</li>
              <li>Şüpheli bir durumda &quot;Oturumu Sonlandır&quot; ile o kullanıcının tüm cihazlardaki oturumu anında kapatılır; &quot;Devre Dışı Bırak&quot; ile hesap tamamen askıya alınır (kayıtları silinmez).</li>
              <li>Kendi hesabınız üzerinde bu sayfadan rol/şifre değişikliği veya devre dışı bırakma yapılamaz.</li>
            </List>
          </Section>

          <Section id="aktivite" title="Aktivite Geçmişi" path="Ayarlar → Aktivite Geçmişi" role="admin" lede="Hassas işlemlerde kimin, ne zaman, neyi değiştirdiğinin kaydı.">
            <List>
              <li>Sipariş oluşturma/düzenleme/silme ve ödeme alma, teklif oluşturma/düzenleme/durum değişikliği/silme/siparişe dönüştürme, cari hareketler, ödeme sözleri ve kullanıcı değişiklikleri kaydedilir.</li>
              <li>Her kayıtta işlemi yapan kullanıcı, tarih-saat ve kısa bir açıklama (ör. plaka ve tutar) görünür. Kayıtlar değiştirilemez.</li>
              <li>Elevire destek ekibi bir sorunu incelemek için hesabınıza girdiğinde &quot;Destek Ekibi Giriş Yaptı&quot; ve &quot;Destek Oturumu Bitti&quot; kayıtları düşer. Destek oturumu en fazla 10 dakika sürer ve varsayılan olarak yalnızca görüntüler; destek ekibinin yaptığı her değişiklik &quot;(destek)&quot; adıyla kayda geçer. Şifreniz ve abonelik ayarlarınız bu oturumda değiştirilemez.</li>
            </List>
          </Section>

          <Section id="ayarlar" title="Genel Ayarlar" role="admin" lede="İşletmenizin panel genelindeki tercihleri — Ayarlar menüsü altında.">
            <List>
              <li><b>Marka</b> — Firma Logosu, Panel Logosu ve Firma Kaşesi görselleri; İş Emri çıktısında ve panel başlığında kullanılır.</li>
              <li><b>Şirket Bilgisi</b> — yetkili adı, telefon, web sitesi; Paylaşılan Stok&apos;ta karşı firmaya gösterilen iletişim bilgisidir.</li>
              <li><b>Fatura Bilgileri</b> — VKN/TCKN, vergi dairesi, adres; abonelik faturanız için kullanılır, kimseyle paylaşılmaz.</li>
              <li><b>Ödeme Şekilleri</b> — Nakit/POS/Cari/Mail Order dışında kendi ödeme tiplerinizi ekleyip kaldırabilirsiniz.</li>
              <li><b>Sipariş Numarasını Elle Gir</b> ve <b>Araç Plakası Zorunlu</b> — sipariş formunun davranışı (bkz. Yeni Sipariş). Daha önce girilmiş siparişler etkilenmez.</li>
              <li><b>Teklif Numarası Biçimi</b> — Sıralı (T-0001) veya Yıllık (T-2026-0001, her yıl 1&apos;den başlar). Yalnızca yeni teklifler etkilenir.</li>
              <li><b>Stoğumu Diğer Firmalarla Paylaş</b> — Paylaşılan Stok özelliğini açar/kapatır.</li>
              <li><b>Depolama uyarı eşiği</b>, <b>Sipariş Listesi varsayılan tarih filtresi</b>, <b>Müşterileri Otomatik Kaydet</b> gibi küçük davranış ayarları.</li>
              <li><b>Maaşı Hakediş Tarihinde Gider Say</b> — Çalışanlar&apos;daki maaşın Raporlar&apos;da hangi ayın gideri sayılacağı: açıkken (varsayılan) hak edildiği ay, kapalıyken ödendiği gün (bkz. Çalışanlar).</li>
              <li><b>Firma Kodu</b> — girişte kullanılan 6 haneli kod, salt okunur olarak burada görüntülenir.</li>
            </List>
          </Section>

          <Section id="profil" title="Profil & Görünüm" path="Ayarlar → Profil" role="all" lede="Kendi hesabınızın ayarları.">
            <List>
              <li>Kullanıcı adınızı ve şifrenizi değiştirebilirsiniz (şifre değişikliğinde mevcut şifre istenir).</li>
              <li><b>Görünüm</b> — Açık, Koyu veya Sistem (cihazınızın ayarını izler) teması. Seçim kullanıcınıza kaydedilir, tüm cihazlarınızda geçerli olur.</li>
            </List>
          </Section>

          <Section id="bildirimler" title="Bildirimler" path="Üst çubuktaki zil simgesi" role="all" lede="Yeni randevu talebi, sabah randevu özeti, ödeme günü ve destek cevabı gibi bildirimler panelde zilin altında toplanır — tarayıcı bildirimlerini açmamış olsanız bile kaçırmazsınız.">
            <List>
              <li>Zilin üzerindeki kırmızı sayı okunmamış bildirim sayısıdır. Zile tıklayınca son 30 günün bildirimleri açılır; bir bildirime tıklayınca ilgili sayfaya gidersiniz ve o bildirim okundu sayılır. <b>Tümünü okundu işaretle</b> hepsini birden okundu yapar. Okundu bilgisi kullanıcınıza özeldir.</li>
              <li>Her kullanıcı yalnızca görme izni olduğu konuları görür: randevu bildirimleri Randevular izni olanlara, müşteri ödeme sözleri Müşteriler izni olanlara, tedarikçi vadeleri Tedarikçiler izni olanlara, destek cevapları herkese. Yönetici hepsini görür.</li>
              <li><b>Sabah bildirimleri</b> (her gün 08:00–09:00 arası): bugün randevunuz varsa &quot;Bugün 5 randevu var — ilki 09:30, müşteri (plaka)&quot; özeti (tıklayınca Takvim&apos;de bugün açılır), bugün ödeme günü olan müşteriler ve bugün vadesi gelen alış faturaları. Randevudan hemen önce ayrıca hatırlatma gönderilmez.</li>
              <li>Zil sayısı sayfa değiştirdiğinizde ve panele geri döndüğünüzde güncellenir; bu cihazda tarayıcı bildirimleri açıksa yeni bildirim geldiği anda da güncellenir. Tarayıcı bildirimleri cihaz başına Randevu Ayarları, Destek ya da Müşteri Detayı&apos;ndaki anahtardan açılır.</li>
              <li>Bildirimler 30 gün saklanır, sonra kendiliğinden silinir.</li>
            </List>
          </Section>

          <Section id="destek" title="Destek" path="Ayarlar → Destek" role="all" lede="Bir sorun ya da isteğinizi bize doğrudan panelden iletebileceğiniz talep sistemi.">
            <List>
              <li>&quot;Yeni Destek Talebi&quot; ile konu ve mesaj yazılır; yanıtlar aynı talebin altında yazışma olarak görünür.</li>
              <li>Size yanıt verildiğinde talep &quot;Sıra sizde&quot; olarak işaretlenir. Yanıt geldiğinde üst çubuktaki zilde bildirim görünür; sayfadaki düğmeyle bu cihazda tarayıcı bildirimlerini açarsanız ayrıca tarayıcı bildirimi de alırsınız (bildirim cihaz başına açılır; aynı cihaz yetkiniz varsa yeni randevu ve sabah bildirimlerini de alır).</li>
              <li>Destek hiçbir izne bağlı değildir — firmanızdaki her kullanıcı talep açabilir.</li>
            </List>
          </Section>

          <Section id="abonelik" title="Abonelik" role="admin" lede="Panel aboneliğinizin yönetildiği sayfa — 7 günlük kartsız deneme sonrası Aylık veya Yıllık plana geçilir.">
            <List>
              <li>Ödeme, iyzico&apos;nun güvenli ödeme formunda alınır — kart bilgisi panelimize hiçbir zaman ulaşmaz.</li>
              <li>Abone olmadan önce Fatura Bilgileri&apos;nin eksiksiz girilip <b>Fatura Bilgilerini Kaydet</b>&apos;e basılmış ve Mesafeli Satış Sözleşmesi&apos;nin onaylanmış olması gerekir; eksik adım plan kartlarının üstündeki notta yazar, o zamana kadar Abone Ol pasiftir.</li>
              <li>Plan değişikliği yalnızca yenileme tarihinize birkaç gün kala yapılabilir; iptal ettiğinizde erişiminiz ödediğiniz dönemin sonuna kadar sürer.</li>
              <li>Deneme süreniz bitmeye yakınken panelde bir hatırlatma banner&apos;ı/penceresi görürsünüz.</li>
            </List>
          </Section>
        </div>
      </div>
    </div>
  );
}
