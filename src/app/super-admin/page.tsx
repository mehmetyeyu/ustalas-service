"use client";

import { useEffect, useState } from "react";
import { formatDate, formatMoney } from "@/lib/format";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatTry } from "@/lib/exchangeRate";
import { CopyBox } from "@/components/CopyBox";
import type { PaymentHistoryRow } from "@/app/api/super-admin/tenants/[id]/payments/route";
import type { ConsistencyCheckResult, OrphanedSubscription } from "@/app/api/super-admin/consistency-check/route";
import { trIncludes } from "@/lib/trSearch";
import { StickyScrollX } from "@/components/StickyScrollX";
import { ADDONS, ADDON_LABELS, isAddon, type Addon } from "@/lib/addons";
import { MfaCard } from "@/components/superadmin/MfaCard";

// paymentStatus'un tam değer haritası iyzico tarafından dokümante edilmemiş
// — gerçek başarılı ödemelerde gözlemlenen tek değer "SUCCESS" (bkz.
// /api/super-admin/tenants/[id]/payments notu, paymentStatus===1'den
// türetiliyor). Tanınmayan bir ham sayı gelirse (ör. bir başarısızlık kodu)
// aşağıdaki fallback (ham metni gösterir) devreye giriyor.
const PAYMENT_STATUS_LABELS: Record<string, { label: string; className: string }> = {
  SUCCESS: { label: "Başarılı", className: "bg-emerald-100 text-emerald-700" },
};

// iyzico'nun IFN mailinden — aynı değerler src/app/api/webhooks/iyzico-fraud/
// [secret]/route.ts'teki REJECTED_STATUSES ile birebir. 1 (temiz) en sık
// görülen/beklenen değer olduğundan HİÇ rozet göstermiyoruz — sadece
// dikkat gerektiren durumlar (inceleniyor/incelendi/reddedildi) vurgulanıyor.
const FRAUD_STATUS_LABELS: Record<number, { label: string; className: string }> = {
  0: { label: "İnceleniyor", className: "bg-amber-100 text-amber-700" },
  2: { label: "İncelendi, Onaylandı", className: "bg-blue-100 text-blue-700" },
  "-1": { label: "Reddedildi", className: "bg-red-100 text-red-700" },
  "-2": { label: "Reddedildi", className: "bg-red-100 text-red-700" },
  "-3": { label: "Reddedildi", className: "bg-red-100 text-red-700" },
};

interface BillingEvent {
  id: number;
  tenant_id: number | null;
  tenant_name: string | null;
  event_type: string;
  detail: string | null;
  created_at: string;
}

const BILLING_EVENT_LABELS: Record<string, { label: string; className: string }> = {
  webhook_success: { label: "Yenileme başarılı", className: "bg-emerald-100 text-emerald-700" },
  webhook_failure: { label: "Yenileme başarısız", className: "bg-red-100 text-red-700" },
  webhook_tenant_not_found: { label: "Eşleşmeyen webhook", className: "bg-amber-100 text-amber-700" },
  webhook_ignored_canceled: { label: "Yenileme yoksayıldı (iptal)", className: "bg-gray-100 text-gray-600" },
  ifn_rejected: { label: "Dolandırıcılık reddi", className: "bg-red-100 text-red-700" },
  ifn_tenant_not_found: { label: "Eşleşmeyen IFN", className: "bg-amber-100 text-amber-700" },
  reprice_success: { label: "Repricing başarılı", className: "bg-blue-100 text-blue-700" },
  reprice_failure: { label: "Repricing başarısız", className: "bg-red-100 text-red-700" },
  consistency_fixed: { label: "Tutarlılık düzeltildi", className: "bg-blue-100 text-blue-700" },
};

interface Tenant {
  id: number;
  name: string;
  code: string;
  slug: string;
  is_active: boolean;
  created_at: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  billing_status: string | null;
  trial_ends_at: string | null;
  plan: string | null;
  billing_cancel_at_period_end: boolean;
  billing_period_ends_at: string | null;
  billing_last_payment_error: string | null;
  // Ücretli ek özellikler (tenant_addons, bkz. docs/e-fatura-tasarim.md §13)
  addons: { addon: string; source: "purchase" | "grant"; price_paid: string | null; created_at: string; revoked_at: string | null }[];
  // Fatura Bilgileri (bkz. /admin/billing InvoiceInfoForm) — burada sadece
  // GÖSTERMEK için: fatura otomasyonu yok, süper admin ödeme geldiğinde
  // bu bilgilerle manuel olarak Nettefatura'ya girip fatura kesiyor
  // (bkz. Ödeme Geçmişi modalı).
  billing_entity_type: string | null;
  billing_tax_id: string | null;
  billing_tax_office: string | null;
  billing_invoice_title: string | null;
  billing_city: string | null;
  billing_district: string | null;
  billing_address: string | null;
}

// isBillingLocked ile AYNI mantık (bkz. src/lib/billing.ts) — burada ayrıca
// "bu tenant şu an GERÇEKTEN ödeyen/aktif bir abone mi" sorusuna cevap
// vermek için (MRR tahmini, bkz. aşağısı) kullanılıyor: 'active' olsa bile
// iptal edilip dönemi geçmişse artık gerçek bir gelir kaynağı değil.
function isEffectivelyActive(t: Tenant): boolean {
  if (t.billing_status !== "active") return false;
  if (t.billing_cancel_at_period_end && t.billing_period_ends_at) {
    return new Date(t.billing_period_ends_at).getTime() > Date.now();
  }
  return true;
}

const BILLING_LABELS: Record<string, { label: string; className: string }> = {
  exempt: { label: "Muaf", className: "bg-gray-100 text-gray-600" },
  trialing: { label: "Deneme", className: "bg-amber-100 text-amber-700" },
  active: { label: "Aktif", className: "bg-emerald-100 text-emerald-700" },
  past_due: { label: "Ödeme Sorunu", className: "bg-red-100 text-red-700" },
  canceled: { label: "İptal", className: "bg-gray-100 text-gray-600" },
};

function BillingBadge({
  status, trialEndsAt, cancelAtPeriodEnd, periodEndsAt,
}: { status: string | null; trialEndsAt: string | null; cancelAtPeriodEnd: boolean; periodEndsAt: string | null }) {
  // billing_status hiçbir yerde koddan 'canceled'a yazılmıyor (bkz.
  // src/app/admin/billing/page.tsx'teki aynı not) — dönem sonu geçmiş
  // iptal edilmiş bir abonelik burada da hâlâ "Aktif" görünürdü.
  const periodEnded = cancelAtPeriodEnd && periodEndsAt != null && new Date(periodEndsAt).getTime() <= Date.now();
  const displayStatus = periodEnded ? "canceled" : status;
  const info = (displayStatus && BILLING_LABELS[displayStatus]) || { label: "—", className: "bg-gray-100 text-gray-500" };
  const daysLeft = status === "trialing" && trialEndsAt
    ? Math.max(0, Math.ceil((new Date(trialEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
    : null;
  return (
    <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap ${info.className}`}>
      {info.label}{daysLeft !== null ? ` (${daysLeft} gün)` : ""}
    </span>
  );
}

export default function SuperAdminPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [platformPricing, setPlatformPricing] = useState<{ monthlyPrice: number; yearlyPrice: number } | null>(null);
  const [loading, setLoading] = useState(true);
  // Fiyat düzenleme formu — bkz. /api/super-admin/pricing. platformPricing
  // yüklenince bu iki input o değerlerle doldurulur (aşağıdaki useEffect).
  const [editingPricing, setEditingPricing] = useState(false);
  const [monthlyPriceInput, setMonthlyPriceInput] = useState("");
  const [yearlyPriceInput, setYearlyPriceInput] = useState("");
  const [savingPricing, setSavingPricing] = useState(false);
  // Ödeme geçmişi modalı — bkz. /api/super-admin/tenants/[id]/payments,
  // her açılışta o an canlı iyzico'dan çekilir (kendi DB'mizde tarih/tutar/
  // durum bilgisi tutulmuyor, sadece IFN eşlemesi için paymentId var).
  const [viewingPaymentsTenant, setViewingPaymentsTenant] = useState<Tenant | null>(null);
  const [payments, setPayments] = useState<PaymentHistoryRow[] | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  // Gerçek toplam gelir — bkz. /api/super-admin/revenue, "tahmini" (vitrin
  // fiyatı üzerinden) MRR kutusundan AYRI: iyzico Raporlama Servisi'nden
  // bu ayın gerçek işlemleri gün gün çekilip toplanıyor.
  const [revenue, setRevenue] = useState<{ totalPayout: number; totalGross: number; totalCommission: number; paymentCount: number } | null>(null);
  const [revenueLoading, setRevenueLoading] = useState(true);
  // Faturalandırma olayları — bkz. /api/super-admin/billing-events,
  // webhook/IFN/repricing olaylarının artık sadece sunucu loglarında değil
  // panelde de görünmesi için.
  const [billingEvents, setBillingEvents] = useState<BillingEvent[]>([]);
  const [billingEventsLoading, setBillingEventsLoading] = useState(true);

  // DB↔iyzico abonelik tutarlılık denetimi — bkz. /api/super-admin/
  // consistency-check. Otomatik çalışmaz, sadece "Tutarlılığı Kontrol Et"
  // butonuyla isteğe bağlı tetiklenir (her tetiklemede aktif tenant sayısı
  // kadar canlı iyzico çağrısı yapıyor).
  const [showConsistencyModal, setShowConsistencyModal] = useState(false);
  const [consistencyResults, setConsistencyResults] = useState<ConsistencyCheckResult[] | null>(null);
  // "Yetim ödeme" — iyzico'da ACTIVE ama bizde hiç referansı olmayan
  // abonelikler (bkz. route'un OrphanedSubscription notu) — tarayıcı
  // callback'e dönmeden kapanırsa oluşur, mevcut mismatch taramasının
  // hiç kapsamadığı ayrı bir durum.
  const [orphanedResults, setOrphanedResults] = useState<OrphanedSubscription[] | null>(null);
  const [consistencyLoading, setConsistencyLoading] = useState(false);
  const [fixingTenantId, setFixingTenantId] = useState<number | null>(null);
  const [fixingOrphanRef, setFixingOrphanRef] = useState<string | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [tenantName, setTenantName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [contactName, setContactName] = useState("");
  const [contactEmail, setContactEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [saving, setSaving] = useState(false);
  // Yeni firma oluşturulunca dönen kod/kullanıcı adı — müşteriye iletilecek
  // bilgi olduğundan, modal kapansa bile kaybolmasın diye ayrı tutulur.
  const [createdInfo, setCreatedInfo] = useState<{ code: string; username: string } | null>(null);

  // Kalıcı silme — geri alınamaz, bu yüzden plain confirm() yerine firma
  // adını yazarak onaylatan ayrı bir modal (bkz. handleDeleteTenant).
  const [deletingTenant, setDeletingTenant] = useState<Tenant | null>(null);
  // Destek oturumu (bkz. src/lib/supportSession.ts): firmaya 10 dk giriş.
  const [supportTenant, setSupportTenant] = useState<Tenant | null>(null);
  const [supportAllowEdit, setSupportAllowEdit] = useState(false);
  const [supportReason, setSupportReason] = useState("");
  const [supportStarting, setSupportStarting] = useState(false);
  async function startSupportSession() {
    if (!supportTenant) return;
    setSupportStarting(true);
    try {
      const r = await fetch(`/api/super-admin/tenants/${supportTenant.id}/support-session`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ allow_edit: supportAllowEdit, reason: supportReason }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(d.error || "Giriş yapılamadı."); return; }
      window.location.assign(d.redirect || "/admin/orders");
    } finally {
      setSupportStarting(false);
    }
  }
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  // Firma hâlâ ödenmiş bir dönemin içindeyse (billing_period_ends_at ileri
  // bir tarihse) ekstra bir "eminim" onayı — silme, kullanım hakkı devam
  // ederken erişimi/veriyi hemen yok eder, bu iptalden (gelecekteki
  // tahsilatları durdurmaktan) farklı bir risk, bkz. aşağıdaki uyarı kutusu.
  const [deleteAckRemainingPeriod, setDeleteAckRemainingPeriod] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function fetchTenants() {
    setLoading(true);
    try {
      const res = await fetch("/api/super-admin/tenants", { cache: "no-store" });
      const data = await res.json();
      setTenants(Array.isArray(data?.tenants) ? data.tenants : []);
      if (data?.platformPricing) {
        setPlatformPricing(data.platformPricing);
        setMonthlyPriceInput(String(data.platformPricing.monthlyPrice));
        setYearlyPriceInput(String(data.platformPricing.yearlyPrice));
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleSavePricing() {
    const monthly = Number(monthlyPriceInput);
    const yearly = Number(yearlyPriceInput);
    if (!Number.isFinite(monthly) || monthly <= 0 || !Number.isFinite(yearly) || yearly <= 0) {
      toast.error("Geçerli aylık ve yıllık fiyat girin.");
      return;
    }
    if (!(await confirm({
      message: "Mevcut aboneliklere dokunulmaz — yeni fiyat sadece bundan sonraki yeni abonelikler ve yenilemelerde geçerli olur. Devam edilsin mi?",
    }))) return;
    setSavingPricing(true);
    try {
      const res = await fetch("/api/super-admin/pricing", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ monthlyPrice: monthly, yearlyPrice: yearly }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Kaydetme başarısız.");
      setPlatformPricing(data);
      setEditingPricing(false);
      toast.success("Fiyat güncellendi.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setSavingPricing(false);
    }
  }

  useEffect(() => {
    fetchTenants();

    fetch("/api/super-admin/revenue")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => setRevenue(data))
      .catch(() => setRevenue(null))
      .finally(() => setRevenueLoading(false));

    fetch("/api/super-admin/billing-events")
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setBillingEvents(Array.isArray(data) ? data : []))
      .catch(() => setBillingEvents([]))
      .finally(() => setBillingEventsLoading(false));
  }, []);

  async function handleToggleActive(t: Tenant) {
    const action = t.is_active ? "pasif" : "aktif";
    if (!(await confirm({ message: `${t.name} firmasını ${action} yapmak istediğinize emin misiniz?`, variant: t.is_active ? "danger" : "default" }))) return;
    setTogglingId(t.id);
    try {
      const res = await fetch(`/api/super-admin/tenants/${t.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !t.is_active }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "İşlem başarısız.");
      await fetchTenants();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setTogglingId(null);
    }
  }

  // Ücretli ek modülü (src/lib/addons.ts ADDONS) elle açar (Hediye Et) ya da
  // geri alır. Hediye de yalnızca firma ücretli aboneyken (ya da muafken) çalışır.
  async function handleAddon(t: Tenant, addon: Addon) {
    const label = ADDON_LABELS[addon];
    const active = t.addons.some((a) => a.addon === addon && !a.revoked_at);
    const message = active
      ? `${t.name} firmasının ${label} modülünü geri almak istediğinize emin misiniz? Modülde oluşmuş kayıtlar görüntülenmeye devam eder, modül yeniden kullanılamaz.`
      : `${t.name} firmasına ${label} modülünü ücretsiz açmak (hediye) istediğinize emin misiniz? Modül yalnızca firma aylık/yıllık aboneyken ya da muafken çalışır.`;
    if (!(await confirm({ message, variant: active ? "danger" : "default" }))) return;
    setTogglingId(t.id);
    try {
      const res = await fetch(`/api/super-admin/tenants/${t.id}/addons`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addon, action: active ? "revoke" : "grant" }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "İşlem başarısız.");
      toast.success(active ? `${label} modülü geri alındı.` : `${label} modülü açıldı.`);
      await fetchTenants();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setTogglingId(null);
    }
  }

  async function openPayments(t: Tenant) {
    setViewingPaymentsTenant(t);
    setPayments(null);
    setPaymentsLoading(true);
    try {
      const res = await fetch(`/api/super-admin/tenants/${t.id}/payments`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ödeme geçmişi alınamadı.");
      setPayments(Array.isArray(data.payments) ? data.payments : []);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
      setPayments([]);
    } finally {
      setPaymentsLoading(false);
    }
  }

  async function handleDeleteTenant() {
    if (!deletingTenant) return;
    if (deleteConfirmName.trim() !== deletingTenant.name) {
      toast.error("Firma adı eşleşmedi.");
      return;
    }
    setDeleting(true);
    try {
      const res = await fetch(`/api/super-admin/tenants/${deletingTenant.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmName: deleteConfirmName.trim() }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Silme başarısız.");
      setDeletingTenant(null);
      await fetchTenants();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleConsistencyCheck() {
    setShowConsistencyModal(true);
    setConsistencyResults(null);
    setOrphanedResults(null);
    setConsistencyLoading(true);
    try {
      const res = await fetch("/api/super-admin/consistency-check");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Tutarlılık denetimi başarısız.");
      const results: ConsistencyCheckResult[] = Array.isArray(data.results) ? data.results : [];
      const orphaned: OrphanedSubscription[] = Array.isArray(data.orphaned) ? data.orphaned : [];
      setConsistencyResults(results);
      setOrphanedResults(orphaned);
      const mismatchCount = results.filter((r) => !r.ok).length;
      if (mismatchCount === 0 && orphaned.length === 0) {
        toast.success(`${results.length} firma kontrol edildi, uyumsuzluk bulunamadı.`);
      } else {
        const parts = [];
        if (mismatchCount > 0) parts.push(`${mismatchCount} uyumsuzluk`);
        if (orphaned.length > 0) parts.push(`${orphaned.length} yetim ödeme`);
        toast.error(`${results.length} firma kontrol edildi — ${parts.join(", ")} bulundu.`);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
      setShowConsistencyModal(false);
    } finally {
      setConsistencyLoading(false);
    }
  }

  async function handleFixConsistency(r: ConsistencyCheckResult) {
    if (!r.suggestedFix) return;
    setFixingTenantId(r.tenantId);
    try {
      const res = await fetch("/api/super-admin/consistency-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: r.tenantId,
          subscriptionRef: r.suggestedFix.subscriptionRef,
          pricingPlanRef: r.suggestedFix.pricingPlanRef,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Düzeltme başarısız.");
      toast.success(`${r.tenantName} için referans düzeltildi.`);
      setConsistencyResults((prev) =>
        (prev ?? []).map((item) =>
          item.tenantId === r.tenantId
            ? { ...item, ok: true, iyzicoStatus: "ACTIVE", subscriptionRef: r.suggestedFix!.subscriptionRef, suggestedFix: undefined }
            : item
        )
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setFixingTenantId(null);
    }
  }

  async function handleFixOrphan(o: OrphanedSubscription) {
    if (!o.suggestedFix) return;
    setFixingOrphanRef(o.subscriptionRef);
    try {
      const res = await fetch("/api/super-admin/consistency-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: o.suggestedFix.tenantId,
          subscriptionRef: o.subscriptionRef,
          pricingPlanRef: o.pricingPlanRef,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Düzeltme başarısız.");
      toast.success(`${o.suggestedFix.tenantName} için abonelik bağlandı.`);
      setOrphanedResults((prev) => (prev ?? []).filter((item) => item.subscriptionRef !== o.subscriptionRef));
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setFixingOrphanRef(null);
    }
  }

  function openAddModal() {
    setTenantName("");
    setAdminUsername("");
    setAdminPassword("");
    setContactName("");
    setContactEmail("");
    setContactPhone("");
    setCreatedInfo(null);
    setShowAddModal(true);
  }

  async function handleAddTenant() {
    if (!tenantName.trim() || !adminUsername.trim() || !adminPassword) {
      toast.error("Firma adı, kullanıcı adı ve şifre zorunludur.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/super-admin/tenants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantName: tenantName.trim(),
          adminUsername: adminUsername.trim(),
          adminPassword,
          contactName: contactName.trim() || undefined,
          contactEmail: contactEmail.trim() || undefined,
          contactPhone: contactPhone.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Kaydetme başarısız.");
      setCreatedInfo({ code: data.code, username: adminUsername.trim() });
      await fetchTenants();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  // MRR tahmini — platform_pricing'teki SABİT TL fiyatı üzerinden, gerçek
  // iyzico plan fiyatları (repricing sonrası tenant'tan tenant'a
  // farklılaşabilir) tek tek çekilmiyor. Yıllık abonelikler 12'ye bölünüp
  // aylığa normalize ediliyor.
  const activeMonthly = tenants.filter((t) => isEffectivelyActive(t) && t.plan === "monthly").length;
  const activeYearly = tenants.filter((t) => isEffectivelyActive(t) && t.plan === "yearly").length;
  const estimatedMrrTry = platformPricing
    ? activeMonthly * platformPricing.monthlyPrice + activeYearly * (platformPricing.yearlyPrice / 12)
    : null;

  const filteredTenants = tenants.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      trIncludes(t.name, q) ||
      t.code.includes(q) ||
      (t.contact_name ? trIncludes(t.contact_name, q) : false) ||
      (t.contact_email?.toLowerCase().includes(q) ?? false) ||
      (t.contact_phone?.includes(q) ?? false)
    );
  });

  return (
    <div>
      <MfaCard />
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-bold text-gray-800">Firmalar</h2>
        <div className="flex items-center gap-3">
          <button
            onClick={handleConsistencyCheck}
            className="border border-gray-300 text-gray-700 hover:bg-gray-50 font-medium px-4 py-2 rounded-lg text-sm transition-colors"
          >
            Tutarlılığı Kontrol Et
          </button>
          <button
            onClick={openAddModal}
            className="bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm transition-colors"
          >
            + Yeni Firma Ekle
          </button>
        </div>
      </div>

      {!loading && tenants.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-xl shadow-sm p-4">
            <div className="text-xs text-gray-500 mb-1">Aktif Abone (Aylık)</div>
            <div className="text-xl font-bold text-gray-800">{activeMonthly}</div>
          </div>
          <div className="bg-white rounded-xl shadow-sm p-4">
            <div className="text-xs text-gray-500 mb-1">Aktif Abone (Yıllık)</div>
            <div className="text-xl font-bold text-gray-800">{activeYearly}</div>
          </div>
          <div className="bg-white rounded-xl shadow-sm p-4">
            <div className="text-xs text-gray-500 mb-1">Tahmini Aylık Gelir</div>
            <div className="text-xl font-bold text-gray-800">
              {estimatedMrrTry != null ? `₺${formatTry(estimatedMrrTry)}` : "—"}
            </div>
            <div className="text-[11px] text-gray-400 mt-0.5">Vitrin fiyatı üzerinden, gösterge amaçlı</div>
          </div>
          <div className="bg-white rounded-xl shadow-sm p-4">
            <div className="text-xs text-gray-500 mb-1">Bu Ay Gerçek Net Gelir</div>
            <div className="text-xl font-bold text-gray-800">
              {revenueLoading ? "…" : revenue ? `₺${formatTry(revenue.totalPayout)}` : "—"}
            </div>
            <div className="text-[11px] text-gray-400 mt-0.5">
              {revenue
                ? `${revenue.paymentCount} tahsilat, ₺${formatTry(revenue.totalCommission)} komisyon düşülmüş`
                : "iyzico Raporlama Servisi'nden"}
            </div>
          </div>
        </div>
      )}

      {platformPricing && (
        <div className="bg-white rounded-xl shadow-sm p-4 mb-6">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-sm font-semibold text-gray-700">Platform Fiyatlandırması</h3>
            {!editingPricing && (
              <button
                onClick={() => setEditingPricing(true)}
                className="text-sm text-blue-600 hover:text-blue-800 font-medium"
              >
                Düzenle
              </button>
            )}
          </div>
          {editingPricing ? (
            <div className="flex flex-wrap items-end gap-4 mt-2">
              <label className="text-sm text-gray-600">
                Aylık (TL)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={monthlyPriceInput}
                  onChange={(e) => setMonthlyPriceInput(e.target.value)}
                  className="block w-32 border border-gray-300 rounded-lg px-3 py-1.5 mt-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <label className="text-sm text-gray-600">
                Yıllık (TL)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={yearlyPriceInput}
                  onChange={(e) => setYearlyPriceInput(e.target.value)}
                  className="block w-32 border border-gray-300 rounded-lg px-3 py-1.5 mt-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </label>
              <button
                onClick={handleSavePricing}
                disabled={savingPricing}
                className="bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-1.5 rounded-lg text-sm transition-colors disabled:opacity-50"
              >
                {savingPricing ? "Kaydediliyor..." : "Kaydet"}
              </button>
              <button
                onClick={() => {
                  setEditingPricing(false);
                  setMonthlyPriceInput(String(platformPricing.monthlyPrice));
                  setYearlyPriceInput(String(platformPricing.yearlyPrice));
                }}
                disabled={savingPricing}
                className="text-sm text-gray-500 hover:text-gray-700 font-medium px-2 py-1.5"
              >
                Vazgeç
              </button>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              Aylık ₺{formatTry(platformPricing.monthlyPrice)} · Yıllık ₺{formatTry(platformPricing.yearlyPrice)}
            </p>
          )}
        </div>
      )}

      {!loading && tenants.length > 0 && (
        <div className="mb-4">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Firma adı, kodu, e-posta ya da telefon ara..."
            className="w-full sm:w-80 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      )}

      {loading ? (
        <div className="text-center text-gray-400 py-12">Yükleniyor...</div>
      ) : tenants.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-400">Henüz firma yok.</div>
      ) : filteredTenants.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-400">Aramayla eşleşen firma yok.</div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-clip">
          <StickyScrollX>
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">Firma Adı</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">İletişim</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">Firma Kodu</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">Kayıt Tarihi</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">Durum</th>
                  <th className="text-left px-4 py-3 font-medium text-gray-600 whitespace-nowrap">Faturalandırma</th>
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredTenants.map((t) => (
                  <tr key={t.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-gray-800 font-medium whitespace-nowrap">{t.name}</td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">
                      {t.contact_name || t.contact_email || t.contact_phone ? (
                        <div className="text-xs">
                          {t.contact_name && <div className="text-gray-700">{t.contact_name}</div>}
                          {t.contact_email && <div>{t.contact_email}</div>}
                          {t.contact_phone && <div>{t.contact_phone}</div>}
                        </div>
                      ) : "—"}
                    </td>
                    <td className="px-4 py-3 text-gray-600 font-mono whitespace-nowrap">{t.code}</td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{formatDate(t.created_at)}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${t.is_active ? "bg-green-100 text-green-700" : "bg-gray-200 text-gray-600"}`}>
                        <i className={`w-1.5 h-1.5 rounded-full ${t.is_active ? "bg-green-600" : "bg-gray-500"}`}></i>
                        {t.is_active ? "Aktif" : "Pasif"}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <BillingBadge
                          status={t.billing_status}
                          trialEndsAt={t.trial_ends_at}
                          cancelAtPeriodEnd={t.billing_status === "active" && t.billing_cancel_at_period_end}
                          periodEndsAt={t.billing_period_ends_at}
                        />
                        {t.plan && (
                          <span className="text-xs text-gray-500">{t.plan === "yearly" ? "Yıllık" : "Aylık"}</span>
                        )}
                      </div>
                      {t.billing_status === "active" && t.billing_period_ends_at && (
                        t.billing_cancel_at_period_end ? (
                          <div className="text-[11px] text-amber-600 mt-0.5">
                            İptal — {formatDate(t.billing_period_ends_at)}&apos;e kadar erişim
                          </div>
                        ) : (
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            Yenileme: {formatDate(t.billing_period_ends_at)}
                          </div>
                        )
                      )}
                      {t.billing_status === "past_due" && t.billing_last_payment_error && (
                        <div className="text-[11px] text-red-500 mt-0.5 max-w-[220px] whitespace-normal">
                          {t.billing_last_payment_error}
                        </div>
                      )}
                      {t.addons.filter((a) => isAddon(a.addon) && !a.revoked_at).map((a) => (
                        <div key={a.addon} className="mt-1">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700">
                            {ADDON_LABELS[a.addon as Addon]} · {a.source === "grant" ? "hediye" : "satın alındı"}
                          </span>
                        </div>
                      ))}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {t.is_active && (
                        <button
                          onClick={() => { setSupportTenant(t); setSupportAllowEdit(false); setSupportReason(""); }}
                          className="text-xs font-semibold text-purple-700 hover:text-purple-900 mr-3"
                        >
                          Giriş Yap
                        </button>
                      )}
                      <button
                        onClick={() => openPayments(t)}
                        className="text-xs font-medium text-blue-600 hover:text-blue-800 mr-3"
                      >
                        Ödemeler
                      </button>
                      {ADDONS.map((addon) => (
                        <button
                          key={addon}
                          onClick={() => handleAddon(t, addon)}
                          disabled={togglingId === t.id}
                          className="text-xs font-medium text-indigo-600 hover:text-indigo-800 disabled:opacity-40 mr-3"
                        >
                          {t.addons.some((a) => a.addon === addon && !a.revoked_at) ? `${ADDON_LABELS[addon]} Geri Al` : `${ADDON_LABELS[addon]} Hediye Et`}
                        </button>
                      ))}
                      <button
                        onClick={() => handleToggleActive(t)}
                        disabled={togglingId === t.id}
                        className={`text-xs font-medium disabled:opacity-40 mr-3 ${t.is_active ? "text-red-500 hover:text-red-700" : "text-green-600 hover:text-green-800"}`}
                      >
                        {togglingId === t.id ? "İşleniyor..." : t.is_active ? "Pasif Yap" : "Aktif Yap"}
                      </button>
                      <button
                        onClick={() => { setDeletingTenant(t); setDeleteConfirmName(""); setDeleteAckRemainingPeriod(false); }}
                        className="text-xs font-medium text-gray-400 hover:text-red-700"
                      >
                        Sil
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StickyScrollX>
        </div>
      )}

      <h2 className="text-lg font-bold text-gray-800 mt-8 mb-4">Son Faturalandırma Olayları</h2>
      {billingEventsLoading ? (
        <div className="text-center text-gray-400 py-8">Yükleniyor...</div>
      ) : billingEvents.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-8 text-center text-gray-400 text-sm">Henüz kayıtlı bir olay yok.</div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                <tr>
                  <th className="text-left px-4 py-2.5 font-medium text-gray-600 whitespace-nowrap">Tarih</th>
                  <th className="text-left px-4 py-2.5 font-medium text-gray-600 whitespace-nowrap">Firma</th>
                  <th className="text-left px-4 py-2.5 font-medium text-gray-600 whitespace-nowrap">Olay</th>
                  <th className="text-left px-4 py-2.5 font-medium text-gray-600">Detay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {billingEvents.map((e) => {
                  const info = BILLING_EVENT_LABELS[e.event_type] || { label: e.event_type, className: "bg-gray-100 text-gray-500" };
                  return (
                    <tr key={e.id}>
                      <td className="px-4 py-2.5 text-gray-500 whitespace-nowrap">{formatDate(e.created_at)}</td>
                      <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{e.tenant_name ?? "—"}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full ${info.className}`}>{info.label}</span>
                      </td>
                      <td className="px-4 py-2.5 text-gray-500">{e.detail ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showAddModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
            <h2 className="text-xl font-bold text-gray-800 mb-4">Yeni Firma Ekle</h2>

            {createdInfo ? (
              <div className="space-y-4">
                <div className="bg-green-50 border border-green-200 rounded-lg p-4 text-sm text-green-800">
                  <p className="font-medium mb-2">Firma oluşturuldu. Müşteriye şu bilgileri iletin:</p>
                  <p>Firma Kodu: <span className="font-mono font-semibold">{createdInfo.code}</span></p>
                  <p>Kullanıcı Adı: <span className="font-semibold">{createdInfo.username}</span></p>
                </div>
                <button
                  onClick={() => setShowAddModal(false)}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-medium py-2.5 rounded-lg transition-colors"
                >
                  Kapat
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-4 mb-5">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Firma Adı</label>
                    <input
                      type="text"
                      value={tenantName}
                      onChange={(e) => setTenantName(e.target.value)}
                      placeholder="Ör. Yılmaz Lastik"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Yönetici Kullanıcı Adı</label>
                    <input
                      type="text"
                      value={adminUsername}
                      onChange={(e) => setAdminUsername(e.target.value)}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Yönetici Şifresi</label>
                    <input
                      type="password"
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="En az 6 karakter"
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="border-t border-gray-100 pt-4">
                    <p className="text-xs text-gray-400 mb-3">İletişim bilgisi (opsiyonel)</p>
                    <div className="space-y-3">
                      <input
                        type="text"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder="Yetkili Ad Soyad"
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <input
                        type="email"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="E-posta"
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <input
                        type="tel"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="Telefon"
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => setShowAddModal(false)}
                    className="flex-1 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50"
                  >
                    İptal
                  </button>
                  <button
                    onClick={handleAddTenant}
                    disabled={saving}
                    className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-2.5 rounded-lg transition-colors"
                  >
                    {saving ? "Kaydediliyor..." : "Kaydet"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {supportTenant && (
        <div role="dialog" aria-modal="true" aria-label="Firmaya giriş yap" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="text-xl font-bold text-gray-800">{supportTenant.name} olarak giriş yap</h2>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-gray-600">
              <li>Firmanın ana yöneticisi olarak en fazla <b>10 dakika</b> paneline girersiniz; süre dolunca Süper Admin&apos;e dönülür.</li>
              <li>Giriş ve çıkış firmanın <b>Aktivite Geçmişi</b>&apos;nde &quot;destek&quot; olarak görünür.</li>
            </ul>
            <label className="mt-4 flex items-start gap-2 rounded-lg border border-gray-200 p-3 text-sm">
              <input type="checkbox" checked={supportAllowEdit} onChange={(e) => setSupportAllowEdit(e.target.checked)} className="mt-0.5" />
              <span><b>Düzenleme izni ver</b><span className="block text-gray-500">İşaretlenmezse salt okunur: görürsünüz ama kaydedemez/silemezsiniz. Yapılan değişiklikler adınızla kayda geçer.</span></span>
            </label>
            {supportAllowEdit && (
              <div className="mt-3">
                <label htmlFor="support-reason" className="mb-1 block text-sm font-medium text-gray-700">Sebep (firmanın Aktivite Geçmişi&apos;nde görünür)</label>
                <input
                  id="support-reason" value={supportReason} onChange={(e) => setSupportReason(e.target.value)} maxLength={500}
                  placeholder="Ör. Destek talebi #42: yanlış girilen siparişi düzeltme"
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
              </div>
            )}
            <p className="mt-3 text-xs text-gray-500">Kullanıcı yönetimi, şifreler, e-Fatura bağlantısı ve abonelik destek oturumunda hiçbir zaman değiştirilemez.</p>
            <div className="mt-6 flex gap-3">
              <button type="button" onClick={() => setSupportTenant(null)} className="flex-1 rounded-lg border border-gray-300 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</button>
              <button type="button" onClick={startSupportSession} disabled={supportStarting || (supportAllowEdit && supportReason.trim().length < 5)} className="flex-1 rounded-lg bg-purple-700 py-2.5 font-semibold text-white hover:bg-purple-800 disabled:opacity-50">
                {supportStarting ? "Açılıyor..." : supportAllowEdit ? "Düzenleyerek Gir" : "Salt Okunur Gir"}
              </button>
            </div>
          </div>
        </div>
      )}

      {deletingTenant && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
            <h2 className="text-xl font-bold text-gray-800 mb-2">Firmayı Kalıcı Olarak Sil</h2>
            <p className="text-sm text-gray-500 mb-4">
              <span className="font-semibold text-gray-700">{deletingTenant.name}</span> firmasına ait TÜM veri
              (siparişler, müşteriler, Cari, Kasa, ürünler, kullanıcılar — her şey) kalıcı olarak silinecek. Bu işlem
              GERİ ALINAMAZ. Sadece geçici olarak erişimi kapatmak istiyorsanız bunun yerine &quot;Pasif Yap&quot;ı kullanın.
            </p>
            {isEffectivelyActive(deletingTenant) && (
              <>
                <p className="text-sm bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-3 py-2 mb-3">
                  Bu firmanın <strong>aktif bir aboneliği</strong> var — silme işlemi iyzico&apos;daki aboneliği de
                  iptal edecek (aksi halde silinen bir firma için tahsilat almaya devam ederdik).
                </p>
                {deletingTenant.billing_period_ends_at && (
                  <p className="text-sm bg-red-50 border border-red-200 text-red-800 rounded-lg px-3 py-2 mb-3">
                    Bu firmanın <strong>{formatDate(deletingTenant.billing_period_ends_at)}</strong> tarihine kadar
                    ödenmiş kullanım hakkı var — iptal gelecekteki tahsilatı durdurur, ama bu firmayı şimdi silmek o
                    tarihe kadar zaten ödenmiş erişimi de hemen sona erdirir.
                  </p>
                )}
                <label className="flex items-start gap-2 text-sm text-gray-700 mb-4">
                  <input
                    type="checkbox"
                    checked={deleteAckRemainingPeriod}
                    onChange={(e) => setDeleteAckRemainingPeriod(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Ödenmiş kullanım hakkına rağmen bu firmayı şimdi silmek istediğimden eminim.</span>
                </label>
              </>
            )}
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Onaylamak için firma adını yazın: <span className="font-mono">{deletingTenant.name}</span>
            </label>
            <input
              type="text"
              value={deleteConfirmName}
              onChange={(e) => setDeleteConfirmName(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 mb-5 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
            <div className="flex gap-3">
              <button
                onClick={() => setDeletingTenant(null)}
                className="flex-1 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50"
              >
                İptal
              </button>
              <button
                onClick={handleDeleteTenant}
                disabled={
                  deleting ||
                  deleteConfirmName.trim() !== deletingTenant.name ||
                  (isEffectivelyActive(deletingTenant) && !deleteAckRemainingPeriod)
                }
                className="flex-1 bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white font-semibold py-2.5 rounded-lg transition-colors"
              >
                {deleting ? "Siliniyor..." : "Kalıcı Olarak Sil"}
              </button>
            </div>
          </div>
        </div>
      )}

      {viewingPaymentsTenant && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-4xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-gray-800">{viewingPaymentsTenant.name} — Ödeme Geçmişi</h2>
              <button
                onClick={() => setViewingPaymentsTenant(null)}
                className="text-gray-400 hover:text-gray-600 text-sm font-medium"
              >
                Kapat
              </button>
            </div>
            {(() => {
              const t = viewingPaymentsTenant;
              const hasInvoiceInfo = t.billing_entity_type && t.billing_tax_id && t.billing_invoice_title;
              return (
                <div className="bg-gray-50 rounded-lg p-4 mb-4">
                  <div className="font-medium text-gray-700 mb-3 text-sm">
                    Fatura Bilgileri{" "}
                    <span className="text-xs font-normal text-gray-400">— Nettefatura&apos;ya girerken kopyalayın</span>
                  </div>
                  {!hasInvoiceInfo ? (
                    <div className="text-gray-400 text-xs">Bu firma henüz fatura bilgilerini tamamlamamış.</div>
                  ) : (
                    <>
                      <div className="text-xs text-gray-500 mb-3">
                        Fatura Tipi:{" "}
                        <span className="font-medium text-gray-700">
                          {t.billing_entity_type === "company" ? "Şirket" : "Şahıs (bireysel/esnaf)"}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
                        <CopyBox
                          label={t.billing_entity_type === "company" ? "VKN" : "TCKN"}
                          value={t.billing_tax_id ?? ""}
                          compact
                        />
                        {t.billing_entity_type === "company" && (
                          <CopyBox label="Vergi Dairesi" value={t.billing_tax_office ?? ""} compact />
                        )}
                        <CopyBox label="Fatura Unvanı / Ad Soyad" value={t.billing_invoice_title ?? ""} compact />
                        <CopyBox label="İl" value={t.billing_city ?? ""} compact />
                        <CopyBox label="İlçe" value={t.billing_district ?? ""} compact />
                      </div>
                      <CopyBox label="Açık Adres" value={t.billing_address ?? ""} />
                    </>
                  )}
                </div>
              );
            })()}
            <div className="overflow-y-auto flex-1">
              {paymentsLoading ? (
                <div className="text-center text-gray-400 py-12">Yükleniyor...</div>
              ) : !payments || payments.length === 0 ? (
                <div className="text-center text-gray-400 py-12">Bu firma için hiç ödeme kaydı yok.</div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tarih</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Ödeme No</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tutar</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Komisyon</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Net Gelir</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Durum</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Hesap Durumu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {payments.map((p, i) => {
                      const info = (p.status && PAYMENT_STATUS_LABELS[p.status]) || { label: p.status ?? "—", className: "bg-gray-100 text-gray-500" };
                      const fraudInfo = p.fraudStatus != null ? FRAUD_STATUS_LABELS[p.fraudStatus] : null;
                      return (
                        <tr key={`${p.paymentId}-${i}`}>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{p.date ? formatDate(new Date(p.date)) : "—"}</td>
                          <td className="px-3 py-2 text-gray-500 font-mono whitespace-nowrap">{p.paymentId}</td>
                          <td className="px-3 py-2 text-right text-gray-800 font-medium whitespace-nowrap">
                            {p.amount != null && p.currencyCode ? formatMoney(p.amount, p.currencyCode) : "—"}
                          </td>
                          <td className="px-3 py-2 text-right text-red-500 whitespace-nowrap">
                            {p.commission != null && p.currencyCode ? `-${formatMoney(p.commission, p.currencyCode)}` : "—"}
                          </td>
                          <td className="px-3 py-2 text-right text-gray-500 whitespace-nowrap">
                            {p.merchantPayoutAmount != null && p.currencyCode ? formatMoney(p.merchantPayoutAmount, p.currencyCode) : "—"}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full ${info.className}`}>{info.label}</span>
                            {fraudInfo && (
                              <span className={`inline-block text-xs font-medium px-2 py-0.5 rounded-full ml-1 ${fraudInfo.className}`}>{fraudInfo.label}</span>
                            )}
                            {p.refundStatus && <div className="text-[11px] text-amber-600 mt-0.5">İade: {p.refundStatus}</div>}
                          </td>
                          <td className="px-3 py-2 whitespace-nowrap">
                            {p.blockageResolvedDate == null ? (
                              <span className="text-gray-400 text-xs">—</span>
                            ) : p.blockageResolvedDate <= Date.now() ? (
                              <span className="text-xs font-medium text-emerald-700">Hesapta</span>
                            ) : (
                              <span className="text-xs font-medium text-amber-600 whitespace-nowrap">
                                Bekliyor ({new Date(p.blockageResolvedDate).toLocaleDateString("tr-TR")})
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t border-gray-200">
                    <tr>
                      <td className="px-3 py-2 text-xs text-gray-500 font-medium" colSpan={2}>Toplam</td>
                      <td></td>
                      <td className="px-3 py-2 text-right text-xs font-medium text-red-500 whitespace-nowrap">
                        -{formatMoney(payments.reduce((sum, p) => sum + (p.commission ?? 0), 0), payments[0]?.currencyCode ?? "TRY")}
                      </td>
                      <td className="px-3 py-2 text-right text-sm font-bold text-gray-800 whitespace-nowrap">
                        {formatMoney(payments.reduce((sum, p) => sum + (p.merchantPayoutAmount ?? 0), 0), payments[0]?.currencyCode ?? "TRY")}
                      </td>
                      <td></td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </div>
          </div>
        </div>
      )}
      {showConsistencyModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-2xl max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-gray-800">DB↔iyzico Tutarlılık Denetimi</h2>
              <button
                onClick={() => setShowConsistencyModal(false)}
                className="text-gray-400 hover:text-gray-600 text-sm font-medium"
              >
                Kapat
              </button>
            </div>
            <div className="overflow-y-auto flex-1">
              {consistencyLoading ? (
                <div className="text-center text-gray-400 py-12">Kontrol ediliyor...</div>
              ) : (!consistencyResults || consistencyResults.length === 0) && (!orphanedResults || orphanedResults.length === 0) ? (
                <div className="text-center text-gray-400 py-12">Kontrol edilecek aktif abonelik bulunamadı.</div>
              ) : (
                <>
                  {consistencyResults && consistencyResults.length > 0 && (
                    <table className="w-full text-sm">
                      <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                        <tr>
                          <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Firma</th>
                          <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Bizdeki Referans</th>
                          <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">iyzico Durumu</th>
                          <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Sonuç</th>
                          <th className="px-3 py-2"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100">
                        {consistencyResults.map((r) => (
                          <tr key={r.tenantId} className={r.ok ? "" : "bg-red-50"}>
                            <td className="px-3 py-2 text-gray-800 font-medium whitespace-nowrap">{r.tenantName}</td>
                            <td className="px-3 py-2 text-gray-500 font-mono text-xs whitespace-nowrap">{r.subscriptionRef}</td>
                            <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{r.iyzicoStatus ?? r.error ?? "—"}</td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {r.ok ? (
                                <span className="inline-block text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Uyumlu</span>
                              ) : (
                                <span className="inline-block text-xs font-medium px-2 py-0.5 rounded-full bg-red-100 text-red-700">Uyumsuz</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {!r.ok && r.suggestedFix && (
                                <button
                                  onClick={() => handleFixConsistency(r)}
                                  disabled={fixingTenantId === r.tenantId}
                                  className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-40"
                                >
                                  {fixingTenantId === r.tenantId ? "Düzeltiliyor..." : "Düzelt"}
                                </button>
                              )}
                              {!r.ok && !r.suggestedFix && !r.error && (
                                <span className="text-xs text-gray-400">Otomatik düzeltme bulunamadı</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                  {orphanedResults && orphanedResults.length > 0 && (
                    <div className={consistencyResults && consistencyResults.length > 0 ? "mt-6" : ""}>
                      <div className="px-3 py-2">
                        <h3 className="text-sm font-semibold text-gray-700">Yetim Ödemeler</h3>
                        <p className="text-xs text-gray-400 mt-0.5">
                          iyzico&apos;da aktif ama bizde hiç kaydı olmayan abonelikler — ödeme sonrası tarayıcı callback&apos;e
                          dönmeden kapanmış olabilir.
                        </p>
                      </div>
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50 border-b border-gray-200 sticky top-0">
                          <tr>
                            <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Abonelik Referansı</th>
                            <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Müşteri E-posta</th>
                            <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Eşleşen Firma</th>
                            <th className="px-3 py-2"></th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {orphanedResults.map((o) => (
                            <tr key={o.subscriptionRef} className="bg-amber-50">
                              <td className="px-3 py-2 text-gray-500 font-mono text-xs whitespace-nowrap">{o.subscriptionRef}</td>
                              <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{o.customerEmail ?? "—"}</td>
                              <td className="px-3 py-2 text-gray-800 whitespace-nowrap">
                                {o.suggestedFix ? o.suggestedFix.tenantName : <span className="text-gray-400">Eşleşme yok</span>}
                              </td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                {o.suggestedFix ? (
                                  <button
                                    onClick={() => handleFixOrphan(o)}
                                    disabled={fixingOrphanRef === o.subscriptionRef}
                                    className="text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-40"
                                  >
                                    {fixingOrphanRef === o.subscriptionRef ? "Bağlanıyor..." : "Firmaya Bağla"}
                                  </button>
                                ) : (
                                  <span className="text-xs text-gray-400">Elle çözülmeli</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
