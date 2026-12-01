# Ön Muhasebe — Tasarım (2026-12-01; Faz 1 kodlandı, bkz. lastik-servis-projesi.md Bölüm 29)

Kaynak: Paraşüt staging analizi (`giderler-nakit-analizi.md`, 2026-12-01; tedarikçi, alış faturası, ödeme, kasa/banka, çek, KDV raporu, gelen e-fatura). Bu doküman o analizi Elevire'nin bugünkü yapısına oturtur. **Kod yazılmadı; §9'daki kararlar bekleniyor.**

## 1. Hedef ve sınır

Elevire, lastik servis akışı (sipariş, depo, stok, randevu) bozulmadan aynı zamanda bir **ön muhasebe** programı olsun: tedarikçiye borç, alış faturası, çek, banka ve KDV özeti Elevire'de tutulabilsin.

**Kapsam dışı (muhasebecinin işi):** yevmiye, mizan, resmi defter, beyanname. Elevire muhasebeciye aylık döküm verir, beyan etmez.

**Paraşüt'ten bilerek almadıklarımız** (lastik servisinde karşılığı yok ya da çok nadir): ÖTV, ÖİV, konaklama vergisi, tevkifat, ihracat faturası, fiyat listesi, cari kategorisi, çoklu depo. Gerekirse sonra eklenir; şema buna engel olmaz.

## 2. Bugün ne var, ne eksik

| Parça | Bugün | Eksik |
|---|---|---|
| Müşteri carisi | `customer_ledger_entries`, FIFO açık kalem, vade, ekstre, tahsilat | — (model örnek alınacak) |
| Tedarikçi | `suppliers`: yalnızca isim (öneri listesi) | Kart (VKN, IBAN, adres), cari, ekstre, açılış bakiyesi |
| Alış | Stok girişi ürün ekranından elle; masraflar ayrı | Alış faturası (hızlı / kalemli), vade, ödeme durumu |
| Kasa | `kasalar` (çoklu, döviz, Nakit/POS'a bağlama, `ext_account_id` = Paraşüt hesabı) + `cash_ledger_entries` + kaynakların UNION'ı | Hesap türü (kasa/banka), banka bilgileri, bakiye sabitleme |
| Çek | Yok | Alınan/verilen çek, portföy, ciro, vadede tahsil/ödeme |
| KDV | `services.vat_rate`, kesilen faturada `invoices.vat_total` | İndirilecek KDV (alış), aylık özet |
| Gelen e-fatura | Yok | Paraşüt'ten alış faturasına dönüştürme |

## 3. Temel tasarım kuralları

1. **Lastik akışı kaynak, ön muhasebe ona bağlanır.** Sipariş, ödeme ve stok ekranları değişmez. Yeni modüller mevcut tablolara kayıt ekler, mevcutları yeniden yazmaz.
2. **Çift sayım yok.** Stok için alınan lastiğin maliyeti raporda zaten satışta (`order_services.cost_price`) gider oluyor. Alış faturasının **stok satırları gider sayılmaz**; yalnızca stok dışı satırlar (kira faturası, elektrik, sarf malzeme) Masraflar'a/rapora girer. Bu kural Raporlar'da tek yerde tanımlanır (Çalışanlar'daki `personnelExpenseKindsSql` gibi).
3. **Müşteri carisiyle aynı model.** Tedarikçi carisi FIFO açık kalem, vade, avans ve ekstreyle müşteri carisinin aynısı. Kullanıcı tek bir mantık öğrenir, kod `src/lib/customerLedger` desenini paylaşır.
4. **Her para hareketinin bir kasası var.** Tedarikçi ödemesi, çek tahsili/ödemesi kasa ekranına yeni bir kaynak olarak düşer (personel ödemesi gibi), kasa bakiyesi tek yerden hesaplanır.
5. **Paraşüt bağlıysa senkron, değilse bağımsız.** Paraşüt bağlı müşteride Elevire'de girilen alış faturası ve ödeme Paraşüt'e de yazılır (aynı faturayı iki yere girmesin). Bağlı değilse Elevire tek başına çalışır.
6. **Modül anahtarı.** Hepsi `src/lib/modules.ts` altında tek bir `isAccountingEnabled` ile açılıp kapanır; ücretli ek olmaya hazır.

## 4. Veri modeli (öneri)

- **`suppliers` genişler:** `tax_no`, `tax_office`, `contact_type` (şahıs/şirket), `phone`, `email`, `address`, `city`, `district`, `iban`, `note`, `archived_at`, `ext_contact_id` (Paraşüt). Ad benzersizliği firma bazında kalır; sipariş satırındaki serbest metin tedarikçi adı değişmez.
  - **Neden müşteriyle tek tablo değil** (Paraşüt öyle yapıyor): `customers` sipariş, araç, filo, cari, e-Fatura alıcısı olarak her yere bağlı; birleştirmek bu bağların hepsine dokunur. Hem müşteri hem tedarikçi olan firma lastik servisinde nadir. Gerekirse bir "bağlantılı cari" alanıyla eşleştirilir.
- **`supplier_ledger_entries`** (müşteri carisinin aynası): tür `ALIS_FATURASI | ODEME | ACILIS | DUZELTME`, yön, tutar, tarih, vade, açıklama, `kasa_id`, `purchase_bill_id`, `check_id`. Açılış bakiyesi dört yönlü (borç, alacak, verilmiş avans, alınmış avans).
- **`purchase_bills`:** tedarikçi, fatura no, tarih, vade, para birimi/kur, açıklama, tür (`hizli`/`kalemli`), ara toplam, indirim, KDV toplamı, genel toplam, durum (iptal/arşiv), `ext_purchase_bill_id`. Ödeme durumu (`odenmedi / kismi / odendi / gecikmis`) **saklanmaz, cari FIFO'dan hesaplanır** (müşteri carisinde olduğu gibi).
- **`purchase_bill_lines`:** ürün (`product_id`, isteğe bağlı) ya da serbest metin, miktar, birim fiyat, KDV oranı (20/10/1/0), indirim, satır toplamı, **`stock_entry_id`** (stok girişi yaptıysa oluşan `product_stock_entries` satırı), gider kategorisi (stok dışı satırda).
- **`kasalar` genişler:** `kind` (`cash | bank`), `bank_name`, `branch`, `account_no`, `iban`, `balance_fixed_at` (bakiye sabitleme). POS ayrı tür değil: "POS" adında bir banka hesabı açılıp POS ödeme tipine bağlanır (bugün zaten `linked_payment_type` ile yapılabiliyor). Kart komisyonu banka gideri olarak Masraflar'a girer.
- **`checks`:** yön (`in` alınan / `out` verilen), müşteri ya da tedarikçi (tam olarak biri), tutar, para birimi, düzenleme ve vade tarihi, banka, çek no, açıklama, durum (`portfoyde | tahsil_edildi | odendi | ciro_edildi`), ciro edilen tedarikçi, tahsil/ödeme kasası ve tarihi.

## 5. Akışlar

1. **Alış faturası (kalemli):** Tedarikçi seç ya da yeni yaz, satır ekle (ürün seçilirse "Stoğa ekle" varsayılan açık), KDV, vade. Kayıtta tek işlemle:
   - tedarikçi carisine borç yazılır;
   - stok satırları için `product_stock_entries` oluşur (alış fiyatı = birim fiyat, KDV hariç);
   - stok dışı satırlar gider olur.
   - "Ödendi" seçilirse aynı işlemde ödeme de yazılır (kasa seçimiyle).
2. **Alış faturası (hızlı):** Toplam + KDV tutarı, stok yok. Fişler ve hizmet faturaları için.
3. **Tedarikçiye ödeme:** Tedarikçi kartından "Ödeme Yap": nakit/havale (kasa seçilir) ya da çek (yeni çek veya portföydeki müşteri çekini ciro et). Ödeme en eski açık faturadan düşer; isterse belirli faturaya bağlanır.
4. **Çek:**
   - Müşteriden çek: müşteri carisinde "Tahsilat Al → Çek". Çek portföye girer, cari kapanır, kasa değişmez.
   - Vadede tahsil: çekten "Tahsil Et" → seçilen kasaya giriş.
   - Ciro: tedarikçi ödemesinde portföydeki çek seçilir → tedarikçi carisi kapanır, çek "ciro edildi".
   - Kendi çekimiz: tedarikçiye "Çek ile Öde" → vadede "Ödendi" → seçilen banka hesabından çıkış.
   - Çekler ekranı: portföy, vadesi yaklaşan/geçen, alınan/verilen toplamları.
5. **Banka:** Kasa ekranında hesap türü seçimi ve banka bilgileri; transfer bugünkü gibi; bakiye sabitleme yeni.
6. **KDV özeti:** Aylık **hesaplanan** (Elevire'den kesilen e-Fatura/e-Arşiv'lerin KDV'si) – **indirilecek** (alış faturalarının KDV'si) = **net**. Belge bazında döküm ve muhasebeciye Excel. Oran (%20/10/1) kırılımı da eklenir; Paraşüt'te yok ama muhasebeci için faydalı.
7. **Gelen e-fatura:** Paraşüt bağlı firmada distribütörün e-faturası listelenir → tedarikçi ve ürün eşleştirilir → alış faturası olur. **Engel:** Paraşüt public API'de gelen e-fatura listesi yok; haber almanın belgelenmiş yolu `inbound_e_invoice` webhook'u, o da Paraşüt'ün üst paketinde ve detayları henüz belli değil (Paraşüt destek cevabı, 2026-12-01). Bu faz Paraşüt netleşince başlar.

## 6. Raporlara etkisi

- **Kâr:** değişmez (stok maliyeti satışta). Yalnızca alış faturalarının stok dışı satırları masrafa eklenir.
- **Kasa / nakit özeti:** tedarikçi ödemeleri ve çek tahsil/ödemeleri yeni kaynak olarak girer.
- **Yeni:** Tedarikçi bakiyeleri (ödenecek toplam, vadesi geçen), çek vade takvimi, KDV özeti.

## 7. Yetki ve gizlilik

- Yeni izin kaynakları: `suppliers` genişler (`manage_balance` eklenir: ödeme ve cari), `purchases` (görüntüle/ekle/düzenle/sil), `checks` (görüntüle/yönet). Kasa izinleri aynı kalır.
- KDV özeti Raporlar izniyle görülür.
- Maaş gizliliği bozulmaz: alış faturası maaş içermez; maaş kategorili stok dışı satır olursa mevcut maskeleme kuralı uygulanır.

## 8. Fazlar

| Faz | İçerik | Bağımlılık |
|---|---|---|
| **1** | Tedarikçi kartı + carisi (açılış bakiyesi, ekstre), alış faturası (hızlı + kalemli, stok girişi), tedarikçiye ödeme (nakit/havale), raporda stok dışı gider | — |
| **2** | Banka hesabı türü, bakiye sabitleme, çek (alınan, verilen, ciro, tahsil/ödeme, Çekler ekranı) | Faz 1 |
| **3** | KDV özeti + muhasebeci Excel'i | Faz 1 (indirilecek), e-Fatura modülü (hesaplanan) |
| **4** | Paraşüt senkronu: tedarikçi, alış faturası, ödeme, çek | Faz 1–2, Paraşüt production onayı |
| **5** | Gelen e-fatura → alış faturası | Paraşüt webhook paketi |

Faz 1 tek başına satılabilir değer: "distribütöre ne kadar borcum var, hangisinin vadesi geldi" sorusunu çözer.

## 9. Kararlar

**Verilenler (2026-12-01):**
- **Senet:** olabilir → çek ekranı "Çek ve Senet" olur; her kayıtta tür (çek/senet), senette banka yerine senet no ve borçlu. Akışlar (portföy, ciro, tahsil, ödeme) aynı.
- **Elle stok girişi:** kalır (sayım ve faturasız giriş için). Alış faturası ikinci bir yol olarak eklenir.
- **Döviz:** Faz 1 yalnızca TL. Şema `currency` alanını taşır, döviz faturası sonraki fazda açılır.

**Müşteri geri bildirimi (Namık, 2026-12-01, ekran taslakları üzerine):**
- Çek ve senet "bizde çok olmaz", senet almıyorlar → çek/senet Faz 2'de kalır ama önceliği düşer; başka müşteriler istemedikçe Faz 1'den sonra hemen yapılmaz. Senet desteği ilk talepte eklenir.
- Tedarikçiye **Mail Order** (kartla) ödeme yapıyorlar → Faz 1'de ödeme şekilleri: Nakit, Havale/EFT, Mail Order. Mail Order bugünkü ödeme tipi gibi bir kasaya/hesaba bağlanır (kart ekstresi/kredi kartı borcu takibi kapsam dışı).
- Döviz faturası distribütörden gelmiyor (perakende müşteriden döviz geliyor; o taraf bugün de var) → Faz 1 TL kararını doğruluyor.
- Ödeme "fatura bazlı değil" düşebilir, vade takibi önemli → en eskiden otomatik eşleşme (önerim) doğrulandı; "elle seç" istisna olarak kalır.
- Eksikleri kullanarak söyleyecekler → Faz 1 erken yayına alınıp geri bildirimle genişletilir.

- **Ücret:** herkese açık başlar (kullanıcı kararı 2026-12-01), `isAccountingEnabled`.
- **Mail Order (uygulamada netleşti):** Elevire'de "<Tedarikçi> Mail Order" müşterinin kartının distribütörün POS'undan çekilmesi demek — para tedarikçiye gider. Bu yüzden tedarikçiye elle "Mail Order ödemesi" yerine, o tedarikçinin Mail Order tahsilatları carisine kendiliğinden ödeme olarak düşer (cari başlangıcından itibaren). Kullanıcı doğruladı (2026-12-01): kart tedarikçinin POS'undan çekilir, para tedarikçiye gider, borçtan düşer.
- **Stok maliyeti KDV dahil:** fatura satırı KDV hariç girilir, stoğa KDV dahil birim maliyet yazılır (sipariş tutarları KDV dahil; kâr aynı tabanda).

**Bekleyenler:**
1. **Satış KDV'si:** yalnızca Elevire'den kesilen faturalar mı (önerim), yoksa tüm siparişler mi?

Ekran taslakları: Design canvas "Elevire Ön Muhasebe Ekranları" (tedarikçi listesi, tedarikçi kartı, alış faturası, ödeme/ciro, çek ve senet, KDV özeti).
