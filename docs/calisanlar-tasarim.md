# Çalışanlar Modülü — Tasarım

Durum (2026-11-30): **Faz 1 yazıldı** (güncel davranış: lastik-servis-projesi.md Bölüm 28). Tasarımdan farklar: Yeni/Düzenle ayrı sayfa değil pencere; liste sayfalanmıyor (firma başına 10–30 çalışan); ekstre Excel'e aktarma henüz yok.

**Kaynaklar:**
- Paraşüt staging analizi (`calisanlar-analizi.md`, 2026-11-30; staging firma 35266, test çalışanı #2467, test maaşı #36334)
- Mevcut Elevire yapıları: Kasa, Masraflar, Sabit Giderler, müşteri cari defteri

**Kullanıcı kararları (2026-11-30):**
1. Maaş, raporda varsayılan olarak **hakediş tarihinde** gider sayılır. Ayarlarda bir anahtarla "ödeme tarihinde"ye çevrilebilir.
2. Sabit maaş Faz 1'de var.
3. Paraşüt senkronu sonra yapılacak (Faz 2). Önce Faz 1 müşterilerde denenecek.
4. Modül şimdilik herkese açık. İleride ücretli yapılabilir (bkz. §8).

---

## 1. Amaç

Lastikçi şu üç soruya cevap ister:
- "Kime ne kadar maaş ya da prim tahakkuk etti?"
- "Ne kadarını ödedim?"
- "Kimde ne kadar avans var?"

Bugün bunlar Masraflar'a "Maaş" diye yazılıyor ya da hiç tutulmuyor. Avans ve kalan borç takip edilemiyor.

Paraşüt'ün modeli bu ihtiyaca uyuyor: çalışana bağlı bir bakiye tutuluyor. Maaş ve prim bakiyeye borç yazıyor, ödeme bakiyeyi kapatıyor, fazla ödeme avans olarak kalıyor. Bu modeli Elevire'ye sadeleştirerek taşıyoruz.

**Kapsam dışı (Faz 1):**
- Döviz (sadece TL)
- Çalışan kategorileri
- Çalışanın kendi masraf fişini girmesi (Paraşüt'teki `managed_by_user`)
- Dosya ekli notlar
- Bordro, SGK ve stopaj (yasal bordro mali müşavirde kalır, burası iç takip)

## 2. Veri modeli

### 2.1 `employees`

| Kolon | Tür | Not |
|---|---|---|
| id | SERIAL PK | `UNIQUE (id, tenant_id)` (diğer tablolardaki desen) |
| tenant_id | INT NOT NULL → tenants | |
| name | VARCHAR(150) NOT NULL | Ad soyad, tek zorunlu alan |
| phone | VARCHAR(20) | `normalizeTurkishPhone` ile |
| email | VARCHAR(254) | `isValidEmail` ile |
| tckn | VARCHAR(11) | 11 hane + algoritma kontrolü (mevcut `classifyTaxId`) |
| iban | VARCHAR(34) | Boşluksuz ve büyük harf saklanır, mod-97 kontrolü. Ekranda 4'lü gruplar |
| start_date, end_date | DATE | İşe giriş/çıkış. Çıkış tarihi sabit maaşı durdurur |
| monthly_salary | DECIMAL(12,2) | Sabit maaş (§4). NULL = sabit maaşı yok |
| salary_due_day | SMALLINT 1–31 | Maaşın ödendiği gün (vade hesabı). Varsayılan 5 |
| user_id | INT → users | İsteğe bağlı panel kullanıcısı bağı (bilgi amaçlı) |
| note | TEXT | Serbest not |
| archived_at | TIMESTAMPTZ | Arşiv (silmek yerine). Arşivli çalışan listede gizli, sabit maaş üretilmez |
| parasut_employee_id | VARCHAR(30) | Faz 2. Faz 1'de boş |
| created_at, updated_at | TIMESTAMPTZ | |

Ad, firma içinde benzersiz olmak zorunda değil; aynı adlı iki usta olabilir.

### 2.2 `employee_entries` (çalışan defteri)

Müşteri cari defteriyle (`customer_ledger_entries`) aynı mantık: tek tablo, yön ve tutar.

| Kolon | Tür | Not |
|---|---|---|
| id | SERIAL PK | |
| tenant_id, employee_id | INT NOT NULL | Bileşik FK `(employee_id, tenant_id)` |
| kind | VARCHAR(10) | `MAAS`, `PRIM`, `ODEME` |
| direction | SMALLINT | `MAAS`/`PRIM` = +1 (biz borçlanırız), `ODEME` = -1. CHECK ile türe bağlı |
| amount | DECIMAL(12,2) > 0 | |
| entry_date | DATE NOT NULL | Maaş/primde **hakediş tarihi**, ödemede **ödeme tarihi** |
| due_date | DATE | Sadece maaş/primde, "Ödeneceği tarih". Gecikmiş/ödenecek ayrımı buradan |
| description | TEXT | "Kasım 2026 maaşı", "Ekim primi" vb. Boş olabilir |
| payment_type | TEXT | Sadece ödemede, zorunlu. Kasa buradan çözülür, Masraflar ile aynı yol (`resolveKasaId`) |
| period | CHAR(7) | Sadece sabit maaştan üretilen kayıtta `YYYY-MM`. Aynı ay iki kez üretilmesin diye `UNIQUE (employee_id, period) WHERE period IS NOT NULL` |
| parasut_id | VARCHAR(30) | Faz 2 |
| created_by | INT → users | |
| created_at | TIMESTAMPTZ | |

**Bakiye:** `SUM(direction * amount)`. Artı değer **Ödenecek** (biz borçluyuz), eksi değer **Avans** (fazla ödendi).

**Açık kalemler ve gecikme:** ödemeler maaş/prim kalemlerine FIFO dağıtılır; en eski vadeli kalem önce kapanır. Müşteri cari defterindeki FIFO mantığı ile aynı kurallar (borç tarihi = hakediş tarihi, avans sonraki kaleme devreder). Dağıtım hesaplanır, tabloya yazılmaz. Kalan tutarı olan bir kalem vadesi geçmişse **Gecikmiş**, geçmemişse **Ödenecek** sayılır.

### 2.3 Ayar

`app_settings.salary_expense_basis VARCHAR(10) NOT NULL DEFAULT 'accrual'`, değerleri `'accrual'` ve `'payment'`. Genel Ayarlar'da anahtar olarak görünür (§5).

### 2.4 Diğer bağlantılar

- `tenantDeletion.ts` tablo listesine: önce `employee_entries`, sonra `employees`.
- `audit_log`: çalışan oluşturma, düzenleme, arşiv ve silme; kayıt ekleme ve silme.
- Kayıt düzeltmesi: hatalı kayıt silinip yeniden girilir. Düzenleme ilk sürümde yok (cari defterdeki gibi). Silme audit'e düşer.

## 3. Raporlar ve Kasa

### 3.1 Raporlar (gider)

Raporlar'daki "Masraf" sorgusuna çalışan giderleri eklenir. Hangi kayıtların sayıldığı ayara bağlı:

| Ayar | Gider sayılan | Hangi tarihte |
|---|---|---|
| **Hakediş (varsayılan)** | MAAS + PRIM | `entry_date` (hakediş). Kasım maaşı Aralık'ta ödense de Kasım giderine yazılır |
| **Ödeme** | ODEME | `entry_date` (ödeme günü). Avans verildiği gün gider olur |

İki ayarda da aynı tutar iki kez sayılmaz: biri seçilince diğeri gider sayılmaz.

Raporda "Masraf" kalemi içinde ayrı bir satır olarak "Personel" görünür. Böylece kâr hesabı değişmez, sadece kaynağı ayrışır.

**Çift sayım riski — gerçek:** iki aktif müşteri de maaşı bugün Masraflar'a yazıyor (kullanıcı bilgisi, 2026-11-30): Ustalas'ta "Ali Maaş", FB Lastik'te "Personal Maaşı" ve "fb maaş" kategorileri var. Çalışanlar'ı kullanmaya başlayıp Masraflar'a yazmaya devam ederlerse maaş iki kez gider sayılır.

**Karar:**
- **Geçmişe dokunulmaz.** Eski masraf kayıtları Masraflar'da kalır; geçmiş raporlar değişmez. Otomatik taşıma yok, çünkü silinmeyen bir taşıma geçmişi çift saydırır.
- **Maaş kategorisi tespiti:** masraf kategorisi adında "maaş", "maas", "personel" ya da "personal" geçiyorsa (Türkçe büyük/küçük harf duyarsız) o kategori maaş kategorisi sayılır.
- **Çalışanlar ekranında:** böyle bir kategori varsa kapatılabilir bir bilgi kutusu çıkar: "Masraflar'da maaş kategorileri var ({adlar}). Maaşları artık buradan girin, Masraflar'a ayrıca yazmayın; yoksa raporda iki kez gider sayılır."
- **Masraflar'da:** firmanın en az bir aktif çalışanı varken bu kategorilerden biriyle masraf eklenirse kayıt yapılır, ama aynı uyarı toast olarak gösterilir.

### 3.2 Kasa

`ODEME` kayıtları Kasa defterine **yeni bir kaynak** olarak (mevcut beş kaynağa altıncı UNION) "çıkış" yönünde girer. Açıklama "Personel ödemesi — {ad}". Kasa, Masraflar ile aynı yoldan `payment_type` üzerinden çözülür.

MAAS ve PRIM kasaya dokunmaz; bunlar sadece tahakkuk.

## 4. Sabit maaş

- **Çalışan kaydında:** "Aylık sabit maaş" ve "Ödeme günü" alanları var.
- **Liste ekranında "Bu Ayın Maaşlarını Ekle" düğmesi:** ay seçilir (varsayılan içinde bulunulan ay) ve bir önizleme penceresi açılır. Pencerede sabit maaşı olan, arşivli olmayan, o ayda çalışan herkes listelenir:
  - İşe giriş tarihi ay sonundan sonra olanlar listeye girmez.
  - Çıkış tarihi ay başından önce olanlar listeye girmez.
  - Tutarlar pencerede düzenlenebilir: kıst ay, kesinti ya da ek gibi durumlar burada elle verilir. Otomatik kıst hesabı yok.
- **Onaylanınca:** her çalışana `MAAS` kaydı açılır.
  - Hakediş tarihi ayın son günü, vade bir sonraki ayın `salary_due_day`'i. Gün o ayda yoksa ayın son günü.
  - Kaydın `period` alanı `YYYY-MM` olur.
  - O ay daha önce eklenmiş çalışanlar listede "eklendi" olarak görünür, tekrar eklenemez (benzersizlik kuralıyla da korunur).
- **Otomatik üretim yok.** Bunu Sabit Giderler'deki gibi kullanıcı başlatır; maaşın ne zaman tahakkuk edeceğine işletme karar verir.

## 5. Ekranlar

Menüde **Çalışanlar**, Masraflar'ın yanında. Yol: `/admin/calisanlar`.

### 5.1 Liste — `/admin/calisanlar`

- **Üstte:**
  - Arama (ad, telefon, e-posta)
  - Filtre: Tümü / Ödenecek olanlar / Avansı olanlar / Bakiyesi olmayanlar
  - "Arşivdekiler" geçişi
  - **Yeni Çalışan** ve **Bu Ayın Maaşlarını Ekle** düğmeleri
- **Satır:**
  - Baş harf avatarı, ad, altında telefon
  - Sağda tutar ve durum etiketi: **Ödenecek** (turuncu), **Gecikmiş** (kırmızı, vadesi geçmiş kalem varsa), **Avans** (mavi) ya da "—"
- **Sıralama:** varsayılan bakiyeye göre azalan. Ada göre sıralanabilir.
- **Altta toplamlar:** "{n} çalışan · Ödenecek {t} · Avans {t}"
- **Boş durumlar:**
  - Hiç çalışan yokken: kısa açıklama ve "Yeni Çalışan".
  - Filtre sonucu boşken: "Kriterlere uygun çalışan yok · Filtreyi temizle".
- **Veri:** TanStack Query, mevcut `src/lib/queries.ts` ve `AFFECTS` yapısı (yazma işlemleri listeyi tazeler). Sayfalama sunucu tarafında; bir firmada 10–30 çalışan beklenir, ama liste sınırsız büyümesin.

### 5.2 Yeni / Düzenle — tek form

- **Alanlar:** Ad soyad*, Telefon, E-posta, TC kimlik no, IBAN (4'lü maske), İşe giriş, İşten çıkış, Aylık sabit maaş, Ödeme günü, Panel kullanıcısı (isteğe bağlı), Not.
- **Doğrulama:** hatalar formun üstünde madde madde gösterilir. TC kimlik no ve IBAN boş bırakılabilir, ama doluysa algoritmayla kontrol edilir (Paraşüt bunları kontrol etmiyor, biz ediyoruz).
- **Düğmeler:** Kaydet, Kaydet ve Yeni Ekle, Vazgeç.

### 5.3 Detay — `/admin/calisanlar/[id]`

- **Başlık:** avatar, ad, Düzenle düğmesi.
- **Bilgi bölümü:** telefon, e-posta, TC kimlik no ve IBAN. IBAN kopyalanabilir; havale için pratik.
- **Bakiye kartı:** Gecikmiş, Ödenecek, Avans ve Bakiye.
- **Aksiyonlar:**
  - **Ödeme / Avans Ver:** tarih, ödeme tipi (kasa), tutar, açıklama. Kalan borç tutarı önerilir; fazlası avans olur ve bu kullanıcıya açıkça söylenir.
  - **Maaş / Prim Ekle:** tür (Maaş/Prim), hakediş tarihi, ödeneceği tarih, tutar, açıklama.
  - **Diğer:** Arşivle / Arşivden çıkar, Sil. Sil sadece hiç kaydı olmayan çalışanda çalışır; kaydı olan arşivlenir.
- **Sekmeler:**
  - **Açık kalemler:** açıklama, vade, kalan.
  - **Hareketler (ekstre):** tür, açıklama, tarih, tutar, bakiye. Kayıt silme buradan yapılır, onay penceresiyle.
- **Dışarı aktarma:** ekstre Excel'e aktarılabilir (müşteri ekstresindeki yapı).

### 5.4 Ayar — Genel Ayarlar

"Personel giderini raporda göster" seçimi, iki seçenekli:
- **Hakediş tarihinde (önerilen):** maaş ve prim, hak edildiği ayın gideri.
- **Ödeme tarihinde:** ödeme ve avans, yapıldığı günün gideri.

Değiştirince geçmiş raporlar da yeni kurala göre hesaplanır; hiçbir şey yeniden yazılmaz, hesap sorguda yapılır. Bunu ayarın açıklamasında belirtiriz.

## 6. Yetkiler

**Güncelleme (kullanıcı kararı 2026-11-30): Çalışanlar yalnızca Yönetici'ye açık.** Personele hiçbir Çalışanlar izni verilemez; aşağıdaki ilk tasarım (personele `employees.*` izinleri) uygulanmadı.

Maaş bilgisinin başka ekranlardan sızmaması için personel maskelenmiş görür (`src/lib/salaryPrivacy.ts`): Kasa'da personel ödemeleri ve maaş masrafları, Masraflar ve Sabit Giderler'de maaş kategorisindeki satırlar kişisiz ("Personel gideri / Personel ödemesi") ve açıklamasız; tutarlar aynı. Raporlar'da personel payı yalnızca Yönetici'ye. Maskeli satırları personel değiştiremez.

## 7. API (JSON, React Native'e hazır)

| Yöntem | Yol | Ne yapar |
|---|---|---|
| GET | `/api/employees?q=&filter=&archived=&sort=&page=` | Liste ve alt toplamlar |
| POST | `/api/employees` | Yeni çalışan |
| GET / PUT / DELETE | `/api/employees/[id]` | Detay (bakiye kartı dahil), düzenleme, silme |
| POST | `/api/employees/[id]/archive` | Arşivle / çıkar (`{ archived: boolean }`) |
| GET | `/api/employees/[id]/entries` | Açık kalemler ve ekstre |
| POST | `/api/employees/[id]/entries` | Maaş / prim / ödeme ekle |
| DELETE | `/api/employees/[id]/entries/[entryId]` | Kayıt sil |
| GET | `/api/employees/payroll?month=YYYY-MM` | Ayın maaş önizlemesi |
| POST | `/api/employees/payroll` | Ayın maaşlarını ekle (`{ month, items: [{ employeeId, amount }] }`) |

Tüm sorgular `tenant_id` ile sınırlı. Başka firmanın kaydına erişim 404 döner, diğer uçlarla aynı.

## 8. Açma / kapama (ileride ücretli yapılabilir)

Modül şimdilik herkese açık, ama tek bir yerden kapatılabilir olmalı.

**Tek kontrol fonksiyonu:** `src/lib/modules.ts` → `isEmployeesEnabled(user)`. Bugün her zaman `true` döner. Şu üç yer yalnızca bu fonksiyona bakar:
- Menü
- Sayfa koruması
- API uçları

**Ücretliye geçiş:**
1. `ADDONS` listesine `"employees"` eklenir.
2. Fonksiyon `hasAddon(..., "employees")` döner.
3. Personel izin ekranında kaynak gizlenir (`ADDON_RESOURCES`).

**Mevcut müşterilerin hakkı:** geçiş anında modülü kullanan firmalara Süper Admin'den toplu "grant" verilebilir (`tenant_addons.source = 'grant'`).

## 9. Açık konular

1. ~~Masraflar'daki maaş kategorileri~~ — kapandı (2026-11-30): Ustalas ve FB Lastik maaşı Masraflar'a yazıyor; uyarı yaklaşımı seçildi, taşıma yok (§3.1).
2. **Prim kaynağı:** ileride iş başına prim (ör. ustanın yaptığı montaj sayısı × tutar) siparişlerden otomatik hesaplanabilir. Faz 1'de prim elle giriliyor.
3. ~~Çıkış yapan çalışan~~ — kapandı (2026-11-30): bakiyesi sıfır değilken de arşivlenebilir; arşivlerken "{ad}'e hâlâ {t} ödenecek / {ad}'de {t} avans görünüyor, yine de arşivlensin mi?" onayı çıkar. Kayıtlar kalır, arşivdekiler listesinden ödeme girilebilir.
4. **KVKK:** çalışan verisinde (TC kimlik no, IBAN) firma veri sorumlusu, Elevire veri işleyen. Gizlilik Sözleşmesi'ne "firmaların personel kayıtları" satırının eklenmesi değerlendirilmeli.

## 10. Faz 2 — Paraşüt senkronu (sonra)

Ayrıntı Faz 1 kullanıldıktan sonra yazılacak. Çerçeve:

- **Tek yön:** Elevire'den Paraşüt'e, e-Faturadaki gibi. Paraşüt'te webhook yok, iki yön çakışma doğurur.
- **Senkronlanacaklar:**
  - **Çalışan:** `POST/PUT /employees`
  - **Maaş ve prim:** `POST /salaries`
  - **Ödeme:** `POST /salaries/{id}/payments` ya da `employee_debit_transactions`
- **Önkoşul — kasa ↔ Paraşüt hesap eşleme ekranı:** tahsilatlar için de eksik olan ekran. Ödemeler bu eşleme olmadan Paraşüt'e gidemez.
- **Bağlanınca içe aktarma:** `GET /employees` ile Paraşüt'teki çalışanlar bir kez Elevire'ye alınır.
- **İstek sınırı:** 10 saniyede 10 istek. Toplu "ayın maaşları" e-Fatura kuyruğu gibi sırayla gider.
- **`tckn` alanı:** Paraşüt'ün herkese açık dokümanında yok, ama API kabul ediyor. Göndermeden önce staging'de doğrulanacak. Belgelenmemiş alana güvenmeme kuralı.
