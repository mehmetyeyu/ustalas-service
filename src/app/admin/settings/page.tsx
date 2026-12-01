"use client";

import { useEffect, useState } from "react";
import { Tooltip } from "@/components/Tooltip";
import { Switch } from "@/components/Switch";
import { CopyBox } from "@/components/CopyBox";
import { useToast } from "@/components/ToastProvider";
import { PROTECTED_PAYMENT_TYPES } from "@/lib/paymentTypes";
import { formatTurkishPhoneInput } from "@/lib/phone";
import InvoiceInfoForm from "@/components/InvoiceInfoForm";
import ImageUploadField from "@/components/ImageUploadField";
import { SettingsPage, SettingsSection } from "@/components/v2/SettingsLayout";
import { useAddon, useAuth, notifySettingsChanged } from "../AuthContext";
import { isUnnamedBusiness } from "@/lib/businessName";
import { EInvoiceSettingsSection } from "@/components/einvoice/EInvoiceSettingsSection";
import { OrderLineDisplayEditor } from "@/components/OrderLineDisplayEditor";
import { DEFAULT_ORDER_LINE_DISPLAY, sanitizeOrderLineDisplay, type OrderLineField } from "@/lib/orderLineDisplay";

export default function GeneralSettingsPage() {
  const einvoice = useAddon("einvoice");
  const toast = useToast();
  const { refresh: refreshAuth } = useAuth();
  const [businessName, setBusinessName] = useState("");
  const [code, setCode] = useState("");
  const [overdueMonths, setOverdueMonths] = useState("6");
  const [paymentTypes, setPaymentTypes] = useState<string[]>([]);
  const [newPaymentType, setNewPaymentType] = useState("");
  const [bookingCapacity, setBookingCapacity] = useState(1);
  const [workingHours, setWorkingHours] = useState<unknown>(null);
  const [autoApprove, setAutoApprove] = useState(false);
  const [maxDaysAhead, setMaxDaysAhead] = useState(30);
  // Randevu Görünümü sayfasının (booking_widget_*) düzenlediği alanlar — aynı
  // sebeple (aşağıdaki useEffect yorumuna bkz.) burada da olduğu gibi
  // korunması gerekiyor.
  const [widgetPreset, setWidgetPreset] = useState("card");
  const [widgetAccentColor, setWidgetAccentColor] = useState("#2563eb");
  const [widgetColumnsTablet, setWidgetColumnsTablet] = useState(1);
  const [widgetColumnsDesktop, setWidgetColumnsDesktop] = useState(1);
  const [widgetTitle, setWidgetTitle] = useState<string | null>(null);
  const [widgetDescription, setWidgetDescription] = useState<string | null>(null);
  const [widgetShowHeadingEmbed, setWidgetShowHeadingEmbed] = useState(false);
  const [autoRegisterCustomers, setAutoRegisterCustomers] = useState(true);
  const [ordersDefaultDateFilter, setOrdersDefaultDateFilter] = useState("");
  const [orderLineDisplay, setOrderLineDisplay] = useState<OrderLineField[]>(DEFAULT_ORDER_LINE_DISPLAY);
  const [customOrderNoEnabled, setCustomOrderNoEnabled] = useState(false);
  const [plateRequired, setPlateRequired] = useState(true);
  // Çalışanlar: maaş/prim raporda hakediş tarihinde mi (açık, varsayılan),
  // ödeme tarihinde mi (kapalı) gider sayılır — bkz. /api/reports.
  const [salaryAccrual, setSalaryAccrual] = useState(true);
  const [quoteNoFormat, setQuoteNoFormat] = useState("simple");
  // Randevu Ayarları sayfasının düzenlediği WhatsApp alanları — aynı sebeple
  // (yukarıdaki widget yorumuna bkz.) burada da olduğu gibi korunması
  // gerekiyor. Token burada hiç tutulmuyor/gönderilmiyor — boş string PUT'ta
  // mevcut token'ın korunmasını sağlıyor (bkz. /api/settings PUT).
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [sharedStockEnabled, setSharedStockEnabled] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [landlinePhone, setLandlinePhone] = useState("");
  const [website, setWebsite] = useState("");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [panelLogoUrl, setPanelLogoUrl] = useState<string | null>(null);
  const [stampUrl, setStampUrl] = useState<string | null>(null);
  const [whatsappPhoneNumberId, setWhatsappPhoneNumberId] = useState<string | null>(null);
  const [whatsappBusinessAccountId, setWhatsappBusinessAccountId] = useState<string | null>(null);
  const [whatsappTemplateName, setWhatsappTemplateName] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/settings", { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Ayarlar yüklenemedi.");
        // Kayıttaki geçici ad kutuda görünmesin — kullanıcı silmekle uğraşmasın.
        setBusinessName(isUnnamedBusiness(data.business_name) ? "" : data.business_name ?? "");
        setCode(data.code ?? "");
        setOverdueMonths(String(data.storage_overdue_months ?? 6));
        setPaymentTypes(Array.isArray(data.payment_types) ? data.payment_types : []);
        // Randevu Ayarları artık ayrı bir sayfada (/admin/appointments/ayarlar)
        // düzenleniyor, ama aynı app_settings satırını paylaştığı için PUT
        // gönderirken bu değerleri olduğu gibi geri yollamamız gerekiyor —
        // yoksa burada kaydedince Randevu Ayarları sıfırlanırdı.
        setBookingCapacity(data.booking_capacity ?? 1);
        setWorkingHours(data.booking_working_hours ?? null);
        setAutoApprove(!!data.booking_auto_approve);
        setMaxDaysAhead(data.booking_max_days_ahead ?? 30);
        setWidgetPreset(data.booking_widget_preset ?? "card");
        setWidgetAccentColor(data.booking_widget_accent_color ?? "#2563eb");
        setWidgetColumnsTablet(data.booking_widget_columns_tablet ?? 1);
        setWidgetColumnsDesktop(data.booking_widget_columns_desktop ?? 1);
        setWidgetTitle(data.booking_widget_title ?? null);
        setWidgetDescription(data.booking_widget_description ?? null);
        setWidgetShowHeadingEmbed(!!data.booking_widget_show_heading_embed);
        setAutoRegisterCustomers(data.auto_register_customers ?? true);
        setOrdersDefaultDateFilter(data.orders_default_date_filter ?? "");
        setOrderLineDisplay(sanitizeOrderLineDisplay(data.order_line_display) ?? DEFAULT_ORDER_LINE_DISPLAY);
        setCustomOrderNoEnabled(!!data.custom_order_no_enabled);
        setPlateRequired(data.plate_required !== false);
        setSalaryAccrual(data.salary_expense_basis !== "payment");
        setQuoteNoFormat(data.quote_no_format === "yearly" ? "yearly" : "simple");
        setWhatsappEnabled(!!data.whatsapp_enabled);
        setSharedStockEnabled(!!data.shared_stock_enabled);
        setWhatsappPhoneNumberId(data.whatsapp_phone_number_id ?? null);
        setWhatsappBusinessAccountId(data.whatsapp_business_account_id ?? null);
        setWhatsappTemplateName(data.whatsapp_template_name ?? null);
        setContactName(data.contact_name ?? "");
        setContactEmail(data.contact_email ?? "");
        setContactPhone(data.contact_phone ?? "");
        setLandlinePhone(data.landline_phone ?? "");
        setWebsite(data.website ?? "");
        setLogoUrl(data.logo_url ?? null);
        setPanelLogoUrl(data.panel_logo_url ?? null);
        setStampUrl(data.stamp_url ?? null);
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Ayarlar yüklenemedi.");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addPaymentType() {
    const v = newPaymentType.trim();
    if (!v || paymentTypes.includes(v)) { setNewPaymentType(""); return; }
    setPaymentTypes([...paymentTypes, v]);
    setNewPaymentType("");
  }

  function removePaymentType(v: string) {
    if (PROTECTED_PAYMENT_TYPES.includes(v)) return;
    setPaymentTypes(paymentTypes.filter((t) => t !== v));
  }

  async function handleSave() {
    if (!businessName.trim()) {
      toast.error("İşletme adı zorunludur.");
      return;
    }
    const months = Number(overdueMonths);
    if (!Number.isInteger(months) || months < 1 || months > 60) {
      toast.error("Depo bekleme uyarı eşiği 1-60 ay arasında olmalıdır.");
      return;
    }
    if (paymentTypes.length === 0) {
      toast.error("En az bir ödeme şekli tanımlı olmalıdır.");
      return;
    }
    if (contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
      toast.error("Geçersiz e-posta adresi.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          business_name: businessName.trim(),
          storage_overdue_months: months,
          payment_types: paymentTypes,
          booking_capacity: bookingCapacity,
          booking_working_hours: workingHours,
          booking_auto_approve: autoApprove,
          booking_max_days_ahead: maxDaysAhead,
          booking_widget_preset: widgetPreset,
          booking_widget_accent_color: widgetAccentColor,
          booking_widget_columns_tablet: widgetColumnsTablet,
          booking_widget_columns_desktop: widgetColumnsDesktop,
          booking_widget_title: widgetTitle,
          booking_widget_description: widgetDescription,
          booking_widget_show_heading_embed: widgetShowHeadingEmbed,
          auto_register_customers: autoRegisterCustomers,
          orders_default_date_filter: ordersDefaultDateFilter,
          order_line_display: orderLineDisplay,
          custom_order_no_enabled: customOrderNoEnabled,
          plate_required: plateRequired,
          salary_expense_basis: salaryAccrual ? "accrual" : "payment",
          quote_no_format: quoteNoFormat,
          whatsapp_enabled: whatsappEnabled,
          shared_stock_enabled: sharedStockEnabled,
          whatsapp_phone_number_id: whatsappPhoneNumberId,
          whatsapp_business_account_id: whatsappBusinessAccountId,
          whatsapp_template_name: whatsappTemplateName,
          contact_name: contactName.trim(),
          contact_email: contactEmail.trim(),
          contact_phone: contactPhone.trim(),
          landline_phone: landlinePhone.trim(),
          website: website.trim(),
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Ayarlar kaydedilemedi.");
      toast.success("Ayarlar başarıyla kaydedildi.");
      // Ödeme tipleri, işletme adı, Sipariş No/Plaka zorunluluğu vb. diğer
      // sayfalarda AuthContext store'undan okunuyor — sayfa yenilemeden
      // yansısın diye bu sekmenin store'u tazelenir, diğer açık sekmelere de
      // haber verilir (bkz. /api/auth/me, AuthContext).
      refreshAuth();
      notifySettingsChanged();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="text-center text-gray-400 py-12">Yükleniyor...</div>;
  }

  return (
    <SettingsPage
      title="Genel Ayarlar"
      description="İşletme bilgileri, marka, ödeme şekilleri ve panel davranışı."
      footer={
        <button
          onClick={handleSave}
          disabled={saving}
          className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-2.5 rounded-lg transition-colors"
        >
          {saving ? "Kaydediliyor..." : "Kaydet"}
        </button>
      }
    >
      <SettingsSection title="İşletme" description="Panelde ve belgelerde görünen işletme adı ile girişte kullanılan firma kodu.">
        <div className="mb-5">
          <label className="block text-sm font-medium text-gray-700 mb-1">İşletme Adı</label>
          <input
            type="text"
            value={businessName}
            onChange={(e) => setBusinessName(e.target.value)}
            placeholder="Ör. Yılmaz Lastik"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <CopyBox compact label="Firma Kodu (giriş için)" value={code} />
      </SettingsSection>

      <SettingsSection
        title="Şirket Bilgisi"
        description={<>Bu bilgiler yalnızca Paylaşılan Stok&apos;ta bir eşleşme bulunduğunda karşı firmaya gösterilir — başka bir yerde paylaşılmaz.</>}
      >
        <div className="grid gap-x-4 sm:grid-cols-2">
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">Yetkili Kişi</label>
          <input
            type="text"
            value={contactName}
            onChange={(e) => setContactName(e.target.value)}
            placeholder="Örn. Ahmet Yılmaz"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">E-posta</label>
          <input
            type="email"
            value={contactEmail}
            onChange={(e) => setContactEmail(e.target.value)}
            placeholder="ornek@firma.com"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">Telefon (Cep)</label>
          <input
            type="tel"
            value={contactPhone}
            onChange={(e) => setContactPhone(formatTurkishPhoneInput(e.target.value))}
            placeholder="0532 000 00 00"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 mb-1">Sabit Telefon</label>
          <input
            type="tel"
            value={landlinePhone}
            onChange={(e) => setLandlinePhone(formatTurkishPhoneInput(e.target.value))}
            placeholder="0212 000 00 00"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Web Sitesi</label>
          <input
            type="text"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            placeholder="www.firmaniz.com"
            className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Marka"
        description={<>Logo panel header&apos;ında, kaşe İş Emri çıktısında, firma logosu ise belgelerin başlığında gösterilir.</>}
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
          <ImageUploadField
            label="Firma Logosu"
            type="logo"
            value={logoUrl}
            onChange={setLogoUrl}
            hint="İş Emri gibi belgelerin başlığında gösterilir."
          />
          <ImageUploadField
            label="Panel Logosu"
            type="panel_logo"
            value={panelLogoUrl}
            onChange={setPanelLogoUrl}
            hint="Admin panel header'ında firma adı yerine gösterilir."
          />
          <ImageUploadField
            label="Firma Kaşesi"
            type="stamp"
            value={stampUrl}
            onChange={setStampUrl}
            hint="İş Emri çıktısındaki kaşe kutusunda gösterilir."
          />
        </div>
      </SettingsSection>

      {/* Şirket Bilgisi kartından KASITLI olarak ayrı — o kart Paylaşılan
          Stok eşleşmesinde karşı firmaya gösterilir, buradaki (VKN/Vergi
          Dairesi) ASLA cross-tenant görünmemeli. */}
      <SettingsSection
        title="Fatura Bilgileri"
        description="Fatura kesimi için kullanılan bilgiler — Abonelik sayfasında ödemeden önce de tamamlanması zorunludur."
      >
        <InvoiceInfoForm bare description="Fatura kesimi için kullanılan bilgiler — Abonelik sayfasında ödemeden önce de tamamlanması zorunludur." />
      </SettingsSection>

      <SettingsSection title="Ödeme Şekilleri" description="Sipariş kapatırken seçilebilen ödeme şekilleri.">

        <div className="mb-4 p-3 bg-amber-50 border border-amber-300 rounded-lg text-amber-800 text-xs leading-relaxed">
          Bu listeyi değiştirirseniz şunlar etkilenir: sipariş kapatma/düzenleme ekranındaki ödeme
          seçenekleri, ve Excel&apos;den sipariş içe aktarımında listede olmayan bir değerin otomatik
          olarak &quot;… Mail Order&quot; sayılması. Geçmiş sipariş kayıtları etkilenmez — orada
          zaten girilmiş olan ödeme şekli metni olduğu gibi kalır.
        </div>

        <div className="flex flex-wrap gap-2 mb-3">
          {paymentTypes.map((t) => {
            const protectedType = PROTECTED_PAYMENT_TYPES.includes(t);
            return (
              <span
                key={t}
                className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1.5 rounded-lg border border-gray-300 text-sm text-gray-700 bg-gray-50"
              >
                {t}
                {protectedType ? (
                  <Tooltip text="Genel bir ödeme tipi olduğu için kaldırılamaz.">
                    <span className="text-gray-300 leading-none cursor-help">🔒</span>
                  </Tooltip>
                ) : (
                  <button
                    type="button"
                    onClick={() => removePaymentType(t)}
                    className="text-gray-400 hover:text-red-600 leading-none"
                    title={`${t}'yi kaldır`}
                  >
                    ×
                  </button>
                )}
              </span>
            );
          })}
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={newPaymentType}
            onChange={(e) => setNewPaymentType(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addPaymentType(); } }}
            placeholder="Yeni ödeme şekli..."
            className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={addPaymentType}
            className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Ekle
          </button>
        </div>
      </SettingsSection>

      <SettingsSection title="Müşteriler">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-medium text-gray-700">Müşterileri Otomatik Kaydet</div>
            <p className="text-xs text-gray-400 mt-0.5">
              Sipariş oluşturma/düzenleme, Excel içe aktarımı veya randevu onayında girilen müşteri
              adı (varsa telefonuyla) otomatik olarak Müşteriler listesine eklensin. Kapatırsanız
              müşteriler yalnızca Müşteriler sayfasından elle eklenmiş olarak listede görünür.
            </p>
          </div>
          <Switch label="Müşterileri Otomatik Kaydet" checked={autoRegisterCustomers} onClick={() => setAutoRegisterCustomers((v) => !v)} />
        </div>
      </SettingsSection>

      <SettingsSection title="Paylaşılan Stok">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-medium text-gray-700">Stoğumu Diğer Firmalarla Paylaş</div>
            <p className="text-xs text-gray-400 mt-0.5">
              Açarsanız diğer paylaşıma açık firmalar sizin stoğunuzu (marka/ebat/sezon/adet, fiyat
              hariç) görebilir, siz de onlarınkini görebilirsiniz — karşılıklıdır. Kapatırsanız
              başkalarının stoğunu da göremezsiniz.
            </p>
          </div>
          <Switch label="Stoğumu Diğer Firmalarla Paylaş" checked={sharedStockEnabled} onClick={() => setSharedStockEnabled((v) => !v)} />
        </div>
      </SettingsSection>

      <SettingsSection title="Sipariş Listesi" description="Sipariş listesi ve yeni sipariş formunun davranışı.">
        <label className="block text-sm font-medium text-gray-700 mb-1">Varsayılan Tarih Filtresi</label>
        <select
          value={ordersDefaultDateFilter}
          onChange={(e) => setOrdersDefaultDateFilter(e.target.value)}
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">Tümü</option>
          <option value="bugun">Bugün</option>
          <option value="bu_hafta">Bu Hafta</option>
          <option value="bu_ay">Bu Ay</option>
        </select>
        <p className="text-xs text-gray-400 mt-1">
          Sipariş Listesi sayfası açıldığında bu tarih aralığı varsayılan olarak uygulanır.
        </p>

        <div className="mt-5 pt-5 border-t border-gray-100">
          <OrderLineDisplayEditor value={orderLineDisplay} onChange={setOrderLineDisplay} />
        </div>

        <div className="flex items-center justify-between mt-5 pt-5 border-t border-gray-100">
          <div>
            <div className="text-sm font-medium text-gray-700">Sipariş Numarasını Elle Gir</div>
            <p className="text-xs text-gray-400 mt-0.5">
              Açarsanız yeni sipariş oluştururken &ldquo;Sipariş No&rdquo; alanı zorunlu olarak elle
              girilir (ör. kendi eski numaralandırma sisteminizden gelen bir numara) ve listede/
              belgelerde o gösterilir. Kapatırsanız (varsayılan) sistem otomatik numara (#id) atamaya
              devam eder. Daha önce girilmiş siparişler bundan etkilenmez.
            </p>
          </div>
          <Switch label="Sipariş Numarasını Elle Gir" checked={customOrderNoEnabled} onClick={() => setCustomOrderNoEnabled((v) => !v)} />
        </div>

        <div className="flex items-center justify-between mt-5 pt-5 border-t border-gray-100">
          <div>
            <div className="text-sm font-medium text-gray-700">Araç Plakası Zorunlu</div>
            <p className="text-xs text-gray-400 mt-0.5">
              Açıksa (varsayılan) yeni sipariş oluştururken Plaka her zaman zorunludur. Kapatırsanız,
              araca bağlı olmayan düz ürün satışlarında (ör. &ldquo;4 lastik al git&rdquo;) Plaka boş
              bırakılabilir — bu durumda Plaka veya Müşteri Adı&rsquo;ndan en az biri girilmek
              zorundadır. Daha önce girilmiş siparişler bundan etkilenmez.
            </p>
          </div>
          <Switch label="Araç Plakası Zorunlu" checked={plateRequired} onClick={() => setPlateRequired((v) => !v)} />
        </div>
      </SettingsSection>

      <SettingsSection title="Teklifler" description="Müşteriye verilen fiyat tekliflerinin numaralandırması.">
        <label className="block text-sm font-medium text-gray-700 mb-1">Teklif Numarası Biçimi</label>
        <select
          value={quoteNoFormat}
          onChange={(e) => setQuoteNoFormat(e.target.value)}
          className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="simple">Sıralı — T-0001, T-0002…</option>
          <option value="yearly">Yıllık — T-{new Date().getFullYear()}-0001 (her yıl 1&rsquo;den başlar)</option>
        </select>
        <p className="text-xs text-gray-400 mt-1">
          Yeni tekliflere uygulanır; daha önce verilmiş tekliflerin numarası değişmez.
        </p>
      </SettingsSection>

      <SettingsSection title="Çalışanlar" description="Maaş, prim ve personel ödemelerinin Raporlar'daki gidere nasıl yansıyacağı.">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-gray-700">Maaşı Hakediş Tarihinde Gider Say</p>
            <p className="text-xs text-gray-400 mt-1">
              {salaryAccrual
                ? "Açık: maaş ve prim, hak edildiği ayın gideri sayılır (Kasım maaşı Aralık'ta ödense de Kasım'a yazılır). Önerilen."
                : "Kapalı: ödeme ve avans, yapıldığı günün gideri sayılır."}{" "}
              Değiştirince geçmiş aylar da yeni kurala göre hesaplanır; hiçbir kayıt değişmez.
            </p>
          </div>
          <Switch label="Maaşı Hakediş Tarihinde Gider Say" checked={salaryAccrual} onClick={() => setSalaryAccrual((v) => !v)} />
        </div>
      </SettingsSection>

      {einvoice && <EInvoiceSettingsSection />}

      <SettingsSection title="Depolama">
        <label className="block text-sm font-medium text-gray-700 mb-1">Depoda Bekleme Uyarı Eşiği (ay)</label>
        <input
          type="number"
          min={1}
          max={60}
          value={overdueMonths}
          onChange={(e) => setOverdueMonths(e.target.value)}
          className="w-32 border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <p className="text-xs text-gray-400 mt-1">
          Depolama listesinde bu süreden uzun süredir bekleyen lastikler uyarı olarak vurgulanır.
        </p>
      </SettingsSection>
    </SettingsPage>
  );
}
