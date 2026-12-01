import type { Metadata } from "next";
import { COMPANY } from "../company";
import { ConsentResetButton } from "../../MetaPixel";

export const metadata: Metadata = { title: "Gizlilik Sözleşmesi — Elevire" };

export default function GizlilikPage() {
  return (
    <>
      <h1>Gizlilik Sözleşmesi ve KVKK Aydınlatma Metni</h1>
      <p className="updated">Son güncelleme: Aralık 2026</p>
      <h2>1. Veri Sorumlusu</h2>
      <p>
        6698 sayılı Kişisel Verilerin Korunması Kanunu (&ldquo;KVKK&rdquo;) uyarınca veri
        sorumlusu, {COMPANY.unvan}&apos;dir ({COMPANY.adres}). Bu metin,{" "}
        {COMPANY.urunAdi} hizmetini kullanan firma yetkilileri ve
        kullanıcılarının kişisel verilerinin nasıl işlendiğini açıklar.
      </p>
      <p>
        Firmanızın {COMPANY.urunAdi} üzerinden KENDİ müşterilerine ait olarak
        girdiği veriler (sipariş, randevu, cari vb. — bkz. Madde 2) bakımından
        veri sorumlusu sıfatı firmanıza aittir; {COMPANY.unvan} bu veriler için
        yalnızca KVKK m.3 anlamında &ldquo;veri işleyen&rdquo; sıfatıyla, hizmetin
        teknik altyapısını sağlar. Bu tür verilerin ilgili kişilere (firmanızın
        müşterilerine) yönelik KVKK yükümlülükleri (aydınlatma, açık rıza vb.)
        firmanıza aittir.
      </p>

      <h2>2. Toplanan Veriler</h2>
      <ul>
        <li>Kayıt sırasında: ad soyad, işletme adı, e-posta, telefon numarası.</li>
        <li>Hizmet kullanımı sırasında: firmanızın kendi girdiği sipariş, müşteri, stok ve muhasebe verileri.</li>
        <li>Randevu talebi sırasında: halka açık randevu formunu dolduran son müşterilerin ad, telefon ve randevu bilgileri; kötüye kullanımı (spam) önlemek amacıyla IP adresi.</li>
        <li>Abonelik/ödeme sırasında: yalnızca abonelik durumu ve plan bilgisi — kart bilgileriniz bizim sunucularımıza hiç ulaşmaz, doğrudan ödeme kuruluşu iyzico&apos;nun güvenli altyapısında işlenir.</li>
        <li>Teknik veriler: oturum/güvenlik amaçlı IP adresi, temel kullanım logları ve (etkinleştirdiyseniz) tarayıcı bildirimi aboneliği bilgileri.</li>
      </ul>

      <h2>3. İşleme Amaçları ve Hukuki Sebep</h2>
      <p>
        Kişisel verileriniz; hizmetin sunulması, hesabınızın oluşturulması ve
        yönetilmesi, abonelik/faturalandırma süreçlerinin yürütülmesi, destek
        taleplerinizin karşılanması ve yasal yükümlülüklerin yerine
        getirilmesi amacıyla, KVKK m.5&apos;te belirtilen &ldquo;sözleşmenin kurulması
        ve ifası&rdquo; ve &ldquo;hukuki yükümlülüğün yerine getirilmesi&rdquo; hukuki
        sebeplerine dayanılarak işlenir. Reklam ölçümü amaçlı Meta Pixel
        çerezleri (bkz. Madde 7) ise yalnızca KVKK m.5/1 uyarınca açık
        rızanıza dayanılarak kullanılır.
      </p>

      <h2>4. Verilerin Aktarılması</h2>
      <p>
        Verileriniz, hizmetin sunulabilmesi için gerekli ölçüde şu üçüncü
        taraflarla paylaşılabilir:
      </p>
      <ul>
        <li><strong>iyzico</strong> — abonelik/ödeme işlemlerinin yürütülmesi için.</li>
        <li><strong>Meta (WhatsApp Business API)</strong> — yalnızca firmanız WhatsApp randevu bildirimini etkinleştirdiyse, müşterinize randevu onay mesajı iletilebilmesi için (ad, telefon, plaka, randevu tarihi/saati).</li>
        <li>Hata izleme/performans aracı (Sentry) — teknik hataların tespit edilip giderilmesi için; kullanıcı adı ve firma bilgisi düzeyinde sınırlı veri işlenir, ekran kaydı veya form içeriği asla gönderilmez.</li>
        <li><strong>Meta Platforms (Meta Pixel)</strong> — yalnızca çerez bandında onay verdiyseniz, tanıtım sayfamızdaki ziyaretinizin ve kayıt butonuna tıklama/kayıt tamamlama olaylarının, Instagram/Facebook reklamlarımızın etkisini ölçmek amacıyla Meta&apos;ya iletilmesi için (tarayıcı/cihaz bilgisi, IP adresi, ziyaret edilen sayfa, çerez kimliği). Formda girdiğiniz ad, e-posta, telefon gibi bilgiler Meta&apos;ya gönderilmez.</li>
        <li><strong>Resend</strong> — hesap e-postalarının (kayıt sonrası giriş bilgileri, şifre sıfırlama) gönderilmesi için (e-posta adresi, firma kodu, kullanıcı adı).</li>
        <li><strong>Cloudflare Turnstile</strong> — kayıt ve şifre sıfırlama formlarının otomatik (bot) kötüye kullanıma karşı korunması için; doğrulama sırasında tarayıcı/cihaz bilgisi ve IP adresi işlenir, reklam veya takip amacıyla kullanılmaz.</li>
        <li>Push bildirim servisleri (Google FCM / Mozilla) — yalnızca tarayıcı bildirimine abone olduysanız, bildirimlerin cihazınıza iletilmesi için.</li>
        <li>Sunucu/altyapı sağlayıcıları — hizmetin barındırılması için (veriler şifreli bağlantılar üzerinden işlenir).</li>
      </ul>
      <p>
        Verileriniz, yukarıdakiler dışında hiçbir üçüncü tarafa satılmaz veya
        kiralanmaz. Yukarıdaki hizmet sağlayıcılarından bir kısmı yurt dışında
        yerleşik olabilir; bu durumda aktarım KVKK ve ilgili mevzuatın öngördüğü
        şartlara uygun şekilde gerçekleştirilir.
      </p>

      <h2>5. Destek Amacıyla Hesap Erişimi</h2>
      <p>
        Bir sorunu incelemek ya da destek talebinizi karşılamak için{" "}
        {"Elevire'nin"} yetkili teknik destek personeli, hesabınızı sizin
        gördüğünüz şekilde görüntüleyebilir. Bu erişim:
      </p>
      <ul>
        <li>yalnızca destek ve hizmetin güvenliği amacıyla, oturum başına en fazla 10 dakika süreyle yapılır;</li>
        <li>varsayılan olarak yalnızca görüntülemedir; hesabınızda değişiklik ancak sizin talebiniz ya da destek için zorunlu hâllerde, gerekçesi kaydedilerek yapılır;</li>
        <li>şifrenizi, kullanıcılarınızı, abonelik ve fatura sağlayıcı ayarlarınızı hiçbir durumda değiştirmez;</li>
        <li>her seferinde panelinizdeki <strong>Aktivite Geçmişi</strong>&apos;ne kaydedilir; yapılan her işlem &ldquo;destek&rdquo; olarak görünür.</li>
      </ul>
      <p>
        Destek personelinin erişimi iki adımlı doğrulama ile korunur ve
        erişim kayıtları silinemez.
      </p>

      <h2>6. Saklama Süresi</h2>
      <p>
        Verileriniz, hesabınız aktif olduğu sürece ve yasal saklama
        yükümlülüklerimizin gerektirdiği süre boyunca saklanır. Hesabınızın
        kapatılmasını talep etmeniz halinde, yasal zorunluluklar dışındaki
        veriler makul bir süre içinde silinir veya anonimleştirilir.
      </p>

      <h2>7. Çerezler</h2>
      <p>
        Hizmetimiz, oturumunuzu açık tutmak (giriş bilgisi) için tek bir
        zorunlu çerez kullanır. Ayrıca tarayıcınızın yerel depolama alanında
        (localStorage/sessionStorage), sunucuya hiç gönderilmeyen, tamamen
        işlevsel bazı tercihler tutulur (ör. listelerde hangi sütunların
        görüneceği, tanıtım turunun gösterilip gösterilmediği).
      </p>
      <p>
        Tanıtım sayfamızda (elevire.yeyu.co) ve kayıt sayfasında, yalnızca
        çerez bandında &ldquo;Kabul Et&rdquo; seçeneğini işaretlemeniz halinde,
        Instagram/Facebook reklamlarımızın etkisini ölçmek için Meta Pixel
        (Meta Platforms Ireland Ltd.) reklam çerezi kullanılır. &ldquo;Reddet&rdquo;
        derseniz veya seçim yapmazsanız Meta&apos;ya hiçbir veri gönderilmez.
        Uygulama paneli (giriş sonrası) içinde reklam çerezi kullanılmaz.
        Verdiğiniz rızayı dilediğiniz zaman <ConsentResetButton /> bağlantısıyla
        geri alabilir, tarayıcınızdan çerezleri silebilirsiniz.
      </p>

      <h2>8. KVKK Kapsamındaki Haklarınız</h2>
      <p>KVKK m.11 uyarınca; kişisel verinizin işlenip işlenmediğini öğrenme, işlenmişse buna ilişkin bilgi talep etme, işlenme amacını ve amacına uygun kullanılıp kullanılmadığını öğrenme, yurt içinde/yurt dışında aktarıldığı üçüncü kişileri bilme, eksik/yanlış işlenmişse düzeltilmesini isteme, silinmesini/yok edilmesini isteme ve bu işlemlerin aktarıldığı üçüncü kişilere bildirilmesini isteme haklarına sahipsiniz.</p>

      <h2>9. Başvuru</h2>
      <p>
        Yukarıdaki haklarınızı kullanmak için{" "}
        <a href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> adresine
        e-posta gönderebilir veya {COMPANY.kep} KEP adresimize resmi
        bildirimde bulunabilirsiniz.
      </p>
    </>
  );
}
