"use client";

import { useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { formatDate, formatCurrency } from "@/lib/format";
import { useViewGuard, usePermission, useAuth } from "../AuthContext";
import { useKasalar, useSuppliers, invalidateAfter } from "@/lib/queries";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { PROTECTED_PAYMENT_TYPES, MAIL_ORDER_SUFFIX } from "@/lib/paymentTypes";
import { KasaSelect } from "@/components/KasaSelect";
import { TRNumberInput } from "@/components/TRNumberInput";
import { useColumnPrefs } from "@/hooks/useColumnPrefs";
import { ColumnPickerMenu } from "@/components/ColumnPickerMenu";
import { trIncludes } from "@/lib/trSearch";
import { useQueryClient } from "@tanstack/react-query";
import { useDialog } from "@/lib/useDialog";
import { StickyScrollX } from "@/components/StickyScrollX";
import { todayIstanbul } from "@/lib/quotes";
import { formatDayTR, promiseStatus } from "@/lib/paymentPromise";

// /api/settings sadece role==='admin' erişebilir (bkz. orders/[id]/page.tsx'teki
// aynı fetch) — customers.manage_balance izni verilmiş ama admin OLMAYAN bir
// personel için 403 döner ve gerçek liste hiç yüklenmez. Diğer sayfalar kendi
// firmaya özel hesaplarını içeren bir varsayılan kullanıyor; burada onun yerine
// her tenant'ta garanti var olan PROTECTED_PAYMENT_TYPES kullanılır (Cari hariç
// — "Mail Order" burada BİLEREK bare bırakılır, aşağıdaki tedarikçi seçiciyle
// "<Tedarikçi> Mail Order" haline getirilir, bkz. orders/[id]/page.tsx'teki
// aynı desen).
const DEFAULT_PAYMENT_OPTIONS = PROTECTED_PAYMENT_TYPES.filter((t) => t !== "Cari");

interface Customer {
  id: number;
  name: string;
  phone: string | null;
  is_corporate: boolean;
  tax_no: string | null;
  contact_name: string | null;
  credit_limit: number | null;
  discount_rate: number | null;
  order_count: number;
  balance: number;
  has_cari_activity: boolean;
  // Ödeme sözü (bkz. src/lib/paymentPromise.ts) — durum bakiyeden türetilir.
  payment_promise_date: string | null;
  payment_promise_amount: number | null;
}

// Ödeme sözü süzgeci: push bildirimi /admin/customers?soz=bugun açar.
type PromiseFilter = "" | "bugun" | "gecmis";

interface CustomerOrder {
  id: number;
  custom_order_no: string | null;
  plate: string | null;
  total_amount: number | null;
  paid_amount: number | null;
  status: "BEKLEMEDE" | "TAMAMLANDI";
  payment_type: string | null;
  created_at: string;
}

interface LedgerEntry {
  id: number;
  entry_type: "SIPARIS" | "MANUEL";
  direction: 1 | -1;
  amount: number;
  payment_type: string | null;
  entry_date: string;
  note: string | null;
  order_id: number | null;
  order_custom_order_no: string | null;
  order_plate: string | null;
  order_lines: OrderLedgerLine[] | null;
  order_total_amount: number | null;
  order_paid_amount: number | null;
  order_notes: string | null;
  kasa_id: number | null;
  running_balance: number;
}

interface OrderLedgerLine {
  name: string;
  quantity: number;
  size_desc: string | null;
  supplier: string | null;
  unit_price: number;
}

// "name" her zaman GÖRÜNÜR (birincil kimlik alanı, Storage/Products'taki
// "kod" gibi gizlenemez) ama Products'taki Ürün Kodu gibi yine de
// sürükleyerek sırası değiştirilebilir — bu yüzden hideable:false olarak
// listede kalıyor, Sütunlar menüsünde checkbox'sız (sadece sürükle tutamacı)
// gösteriliyor.
const COLUMNS: { key: SortKey; label: string; defaultVisible: boolean; hideable: boolean; align: "left" | "right" }[] = [
  { key: "name", label: "Müşteri Adı", defaultVisible: true, hideable: false, align: "left" },
  { key: "balance", label: "Bakiye", defaultVisible: true, hideable: true, align: "right" },
  { key: "phone", label: "Telefon", defaultVisible: true, hideable: true, align: "left" },
  { key: "order_count", label: "Sipariş Sayısı", defaultVisible: false, hideable: true, align: "right" },
];

type SortKey = "name" | "phone" | "order_count" | "balance";

export default function CustomersPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const allowed = useViewGuard("customers");
  const canCreate = usePermission("customers.create");
  const canEdit = usePermission("customers.edit");
  const canDelete = usePermission("customers.delete");
  // Siparişler popup'ı tutar/ödeme tipi gibi finansal veri gösteriyor —
  // orders.view de gerekli (bkz. /api/customers/:id/orders).
  const canViewOrders = usePermission("orders.view");
  const canManageBalance = usePermission("customers.manage_balance");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const showFormDialog = useDialog(() => setShowForm(false));
  const [editItem, setEditItem] = useState<Customer | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [isCorporate, setIsCorporate] = useState(false);
  const [taxNo, setTaxNo] = useState("");
  const [contactName, setContactName] = useState("");
  const [creditLimit, setCreditLimit] = useState("");
  const [discountRate, setDiscountRate] = useState("");
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  // Cari (en az bir cari hareketi olan) ile perakende (hiç olmayan) müşteriler
  // aynı listede karışıyordu (bkz. görüşme notları) — has_cari_activity
  // (bkz. GET /api/customers) üzerinden ayrılıyor, yeni bir alan gerekmedi.
  // Kurumsal müşteriler (is_corporate) kendi sekmesinde — diğer ikisine girmez.
  const [activeTab, setActiveTab] = useState<"cari" | "kurumsal" | "perakende">("cari");
  const [promiseFilter, setPromiseFilter] = useState<PromiseFilter>("");
  useEffect(() => {
    // useSearchParams Suspense sınırı isterdi; yalnızca ilk açılışta okunur.
    const soz = new URLSearchParams(window.location.search).get("soz");
    if (soz === "bugun" || soz === "gecmis") setPromiseFilter(soz);
  }, []);
  const {
    visibleCols, toggleVisible, showColPicker, setShowColPicker,
    orderedColumns, menuColumns,
    dragColKey, setDragColKey, handleColDragOver, commitColDrag, cancelColDrag, reorderable,
  } = useColumnPrefs(COLUMNS, { visibleColsKey: "customers_visible_cols", colOrderKey: "customers_col_order" });
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function SortTh({ sortK, label, align = "left" }: { sortK: SortKey; label: string; align?: "left" | "right" }) {
    const active = sortKey === sortK;
    return (
      <th
        onClick={() => toggleSort(sortK)}
        className={`px-4 py-3 font-medium text-gray-600 whitespace-nowrap cursor-pointer select-none hover:text-gray-900 ${align === "right" ? "text-right" : "text-left"}`}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          <span className={`text-[10px] ${active ? "text-blue-600" : "text-gray-300"}`}>
            {active ? (sortDir === "asc" ? "▲" : "▼") : "▲"}
          </span>
        </span>
      </th>
    );
  }

  const [ordersModalCustomer, setOrdersModalCustomer] = useState<Customer | null>(null);
  const ordersModalCustomerDialog = useDialog(() => setOrdersModalCustomer(null));
  const [customerOrders, setCustomerOrders] = useState<CustomerOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ledgerModalCustomer, setLedgerModalCustomer] = useState<Customer | null>(null);
  const ledgerModalCustomerDialog = useDialog(() => setLedgerModalCustomer(null));
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [ledgerBalance, setLedgerBalance] = useState(0);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [paymentModalCustomer, setPaymentModalCustomer] = useState<Customer | null>(null);
  const paymentModalCustomerDialog = useDialog(() => setPaymentModalCustomer(null));
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);
  const [deletingEntryId, setDeletingEntryId] = useState<number | null>(null);
  const [paymentDirection, setPaymentDirection] = useState<1 | -1>(-1);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentType, setPaymentType] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
  // Genel Ayarlar'daki ödeme tipleri (Cari hariç — tahsilat zaten cariye) —
  // AuthContext store'undan (bkz. /api/auth/me), ayrı istek yok.
  const { user: authUser } = useAuth();
  const paymentOptions = authUser?.paymentTypes.length
    ? authUser.paymentTypes.filter((t) => t !== "Cari")
    : DEFAULT_PAYMENT_OPTIONS;
  const [paymentKasaId, setPaymentKasaId] = useState<number | null>(null);
  // Nakit ödeme/tahsilat her zaman TL'dir — döviz kasaları bu seçicide görünmez.
  // Kasa listesi TanStack önbelleğinden (bkz. src/lib/queries.ts).
  const kasalarData = useKasalar().data;
  const kasaOptions = useMemo(() => (kasalarData ?? []).filter((k) => k.currency === "TRY"), [kasalarData]);
  const suppliersData = useSuppliers().data;
  const supplierOptions = useMemo(() => (suppliersData ?? []).map((s) => s.name), [suppliersData]);
  const [savingPayment, setSavingPayment] = useState(false);

  async function fetchCustomers() {
    // GET /api/customers tarayıcı önbelleğine izin verir (Cache-Control) — bu
    // yönetim ekranı bir ekleme/düzenleme/silmeden hemen sonra her zaman güncel
    // veriyi göstermeli, o yüzden önbellek burada devre dışı bırakılır.
    const res = await fetch("/api/customers?withCounts=1&withBalance=1", { cache: "no-store" });
    const data = await res.json();
    setCustomers(Array.isArray(data) ? data : []);
    setLoading(false);
  }

  useEffect(() => {
    fetchCustomers();
  }, []);

  async function openOrders(c: Customer) {
    setOrdersModalCustomer(c);
    setCustomerOrders([]);
    setOrdersLoading(true);
    try {
      const res = await fetch(`/api/customers/${c.id}/orders`);
      const data = await res.json();
      setCustomerOrders(Array.isArray(data) ? data : []);
    } finally {
      setOrdersLoading(false);
    }
  }

  async function openLedger(c: Customer) {
    setLedgerModalCustomer(c);
    setLedgerEntries([]);
    setLedgerBalance(0);
    setLedgerLoading(true);
    try {
      const res = await fetch(`/api/customers/${c.id}/ledger`, { cache: "no-store" });
      const data = await res.json();
      setLedgerEntries(Array.isArray(data.entries) ? data.entries : []);
      setLedgerBalance(Number(data.balance) || 0);
    } finally {
      setLedgerLoading(false);
    }
  }

  function openPaymentModal(c: Customer) {
    setPaymentModalCustomer(c);
    setEditingEntryId(null);
    setPaymentDirection(-1);
    setPaymentAmount("");
    setPaymentType("");
    setPaymentKasaId(null);
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentNote("");
  }

  function openEditEntry(c: Customer, entry: LedgerEntry) {
    setPaymentModalCustomer(c);
    setEditingEntryId(entry.id);
    setPaymentDirection(entry.direction);
    setPaymentAmount(String(entry.amount));
    setPaymentType(entry.payment_type || "");
    setPaymentKasaId(entry.kasa_id);
    setPaymentDate(entry.entry_date);
    setPaymentNote(entry.note || "");
  }

  async function refreshAfterLedgerChange(customerId: number) {
    invalidateAfter(queryClient, "customer");
    await Promise.all([
      fetchCustomers(),
      ledgerModalCustomer?.id === customerId ? openLedger(ledgerModalCustomer) : Promise.resolve(),
    ]);
  }

  async function handleDeleteEntry(customerId: number, entryId: number) {
    if (!(await confirm({ message: "Bu cari hareketi silmek istediğinize emin misiniz?", confirmText: "Sil", variant: "danger" }))) return;
    if (deletingEntryId !== null) return;
    setDeletingEntryId(entryId);
    try {
      const res = await fetch(`/api/customers/${customerId}/payments/${entryId}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Silinemedi.");
      await refreshAfterLedgerChange(customerId);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setDeletingEntryId(null);
    }
  }

  async function submitPayment() {
    if (!paymentModalCustomer) return;
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Geçerli bir tutar girin.");
      return;
    }
    if (paymentDirection === -1 && !paymentType) {
      toast.error("Ödeme şekli zorunludur.");
      return;
    }
    setSavingPayment(true);
    try {
      const url = editingEntryId !== null
        ? `/api/customers/${paymentModalCustomer.id}/payments/${editingEntryId}`
        : `/api/customers/${paymentModalCustomer.id}/payments`;
      const res = await fetch(url, {
        method: editingEntryId !== null ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction: paymentDirection,
          amount,
          payment_type: paymentDirection === -1 ? paymentType : null,
          kasa_id: paymentDirection === -1 && paymentType === "Nakit" ? paymentKasaId : null,
          entry_date: paymentDate || null,
          note: paymentNote.trim() || null,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Kaydetme başarısız.");
      setPaymentModalCustomer(null);
      await refreshAfterLedgerChange(paymentModalCustomer.id);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setSavingPayment(false);
    }
  }

  function openNew() {
    setEditItem(null);
    setName("");
    setPhone("");
    setIsCorporate(activeTab === "kurumsal");
    setTaxNo("");
    setContactName("");
    setCreditLimit("");
    setDiscountRate("");
    setShowForm(true);
  }

  function openEdit(c: Customer) {
    setEditItem(c);
    setName(c.name);
    setPhone(c.phone || "");
    setIsCorporate(c.is_corporate);
    setTaxNo(c.tax_no || "");
    setContactName(c.contact_name || "");
    setCreditLimit(c.credit_limit != null ? String(c.credit_limit) : "");
    setDiscountRate(c.discount_rate != null ? String(c.discount_rate) : "");
    setShowForm(true);
  }

  async function handleSave() {
    if (!name.trim()) {
      toast.error("Müşteri adı zorunludur.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(editItem ? `/api/customers/${editItem.id}` : "/api/customers", {
        method: editItem ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          phone: phone.trim() || null,
          is_corporate: isCorporate,
          tax_no: isCorporate ? taxNo.trim() || null : null,
          contact_name: isCorporate ? contactName.trim() || null : null,
          credit_limit: creditLimit.trim() ? Number(creditLimit) : null,
          discount_rate: isCorporate && discountRate.trim() ? Number(discountRate) : null,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Kaydetme başarısız.");
      setShowForm(false);
      invalidateAfter(queryClient, "customer");
      await fetchCustomers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/customers/import", { method: "POST", body: fd });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "İçe aktarılamadı.");
      const parts = [`${data.created} yeni müşteri eklendi`];
      if (data.updated) parts.push(`${data.updated} müşterinin boş alanları dolduruldu`);
      if (data.unchanged) parts.push(`${data.unchanged} müşteri zaten kayıtlı`);
      if (data.skipped) parts.push(`${data.skipped} satır adı olmadığı için atlandı`);
      if (data.ambiguous) parts.push(`${data.ambiguous} satır benzer adlı birden çok müşteri olduğu için atlandı`);
      const message = `${parts.join(", ")}.`;
      if (data.ambiguous) toast.warning(message);
      else toast.success(message);
      invalidateAfter(queryClient, "customer");
      await fetchCustomers();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDelete(id: number) {
    if (!(await confirm({ message: "Bu müşteriyi silmek istediğinize emin misiniz?", confirmText: "Sil", variant: "danger" }))) return;
    const res = await fetch(`/api/customers/${id}`, { method: "DELETE" });
    invalidateAfter(queryClient, "customer");
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      toast.error(data.error ?? "Müşteri silinemedi.");
      return;
    }
    await fetchCustomers();
  }

  const kurumsalCustomers = customers.filter((c) => c.is_corporate);
  const cariCustomers = customers.filter((c) => !c.is_corporate && c.has_cari_activity);
  const perakendeCustomers = customers.filter((c) => !c.is_corporate && !c.has_cari_activity);
  // Ödeme sözü süzgeci sekmelerden bağımsızdır (kurumsal müşterinin de sözü
  // olabilir): seçiliyken tüm müşteriler arasından süzülür.
  const today = todayIstanbul();
  const promiseOf = (c: Customer) => promiseStatus(c.payment_promise_date, c.balance, today);
  const promiseToday = customers.filter((c) => promiseOf(c) === "today");
  const promiseOverdue = customers.filter((c) => promiseOf(c) === "overdue");
  const tabCustomers = promiseFilter === "bugun" ? promiseToday
    : promiseFilter === "gecmis" ? promiseOverdue
    : activeTab === "cari" ? cariCustomers : activeTab === "kurumsal" ? kurumsalCustomers : perakendeCustomers;
  const filtered = search
    ? tabCustomers.filter((c) => trIncludes(c.name, search))
    : tabCustomers;

  // Tüm müşteriler tek seferde (sayfalama olmadan) çekildiğinden sıralama
  // istemci tarafında yapılır — Products'taki sunucu taraflı sıralamanın
  // aksine burada ekstra bir API isteğine gerek yok.
  const sorted = [...filtered].sort((a, b) => {
    const dir = sortDir === "asc" ? 1 : -1;
    if (sortKey === "name") return a.name.localeCompare(b.name, "tr-TR") * dir;
    if (sortKey === "phone") return (a.phone ?? "").localeCompare(b.phone ?? "", "tr-TR") * dir;
    if (sortKey === "order_count") return (a.order_count - b.order_count) * dir;
    return (a.balance - b.balance) * dir;
  });

  // Çalışana "git şu müşterilerden tahsil et" diye verilebilecek somut bir
  // özet — customers.view zaten sayfa girişinde şart koşulduğundan (bkz.
  // useViewGuard) burada ayrıca izin kontrolüne gerek yok.
  const totalDebt = customers.reduce((sum, c) => sum + (c.balance > 0.009 ? c.balance : 0), 0);
  const totalCredit = customers.reduce((sum, c) => sum + (c.balance < -0.009 ? -c.balance : 0), 0);

  // "Mail Order" tek başına geçersizdir, bir tedarikçiyle birleşip
  // "<Tedarikçi> Mail Order" olmalıdır — bkz. orders/[id]/page.tsx'teki aynı desen.
  const isMailOrderPayment = paymentType === "Mail Order" || paymentType.endsWith(MAIL_ORDER_SUFFIX);
  const paymentTypeBase = isMailOrderPayment ? "Mail Order" : paymentType;
  const mailOrderSupplier = paymentType.endsWith(MAIL_ORDER_SUFFIX) ? paymentType.slice(0, -MAIL_ORDER_SUFFIX.length) : "";

  if (!allowed) return null;

  return (
    <div onClick={() => setShowColPicker(false)}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Müşteriler</h1>
        <div className="flex flex-wrap gap-2 self-start sm:self-auto sm:justify-end">
          {canCreate && (
            <>
              <input type="file" accept=".xlsx,.xls" ref={fileInputRef} onChange={handleImport} className="hidden" aria-label="Müşteri listesi Excel dosyası" />
              <button
                onClick={() => { window.location.href = "/api/customers/import/template"; }}
                title="Yalnızca Müşteri Adı zorunludur. Aynı adla kayıtlı müşteride yalnızca boş alanlar dolar. Cari bakiye aktarılmaz."
                className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-500 font-medium px-4 py-2 rounded-lg text-sm transition-colors"
              >
                Şablon İndir
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium px-4 py-2 rounded-lg text-sm transition-colors disabled:opacity-50"
              >
                {importing ? "İçe Aktarılıyor..." : "İçeri Aktar"}
              </button>
            </>
          )}
          <button
            onClick={() => { window.location.href = "/api/customers/export"; }}
            className="bg-white border border-gray-300 hover:bg-gray-50 text-gray-700 font-medium px-4 py-2 rounded-lg text-sm transition-colors"
          >
            Borç/Alacak Listesini İndir
          </button>
          {canCreate && (
            <button
              onClick={openNew}
              className="bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm transition-colors"
            >
              + Yeni Müşteri
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 mb-6">
        <div className="bg-white rounded-xl shadow-sm p-4 min-w-0">
          <p className="text-xs text-gray-500 mb-1">Toplam Borç (bize)</p>
          <p className="text-xl sm:text-2xl font-bold text-red-600 truncate">{formatCurrency(totalDebt)}</p>
        </div>
        <div className="bg-white rounded-xl shadow-sm p-4 min-w-0">
          <p className="text-xs text-gray-500 mb-1">Toplam Alacak (onlarda)</p>
          <p className="text-xl sm:text-2xl font-bold text-green-600 truncate">{formatCurrency(totalCredit)}</p>
        </div>
      </div>

      {/* Sekmeler: Cari (en az bir cari hareketi olan) / Perakende (hiç
          olmayan) — daha önce tek listede karışıyorlardı. */}
      <div className="flex gap-1 mb-6 border-b border-gray-200">
        <button
          onClick={() => { setActiveTab("cari"); setPromiseFilter(""); }}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${activeTab === "cari" && !promiseFilter ? "border-blue-600 text-blue-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}
        >
          Cari Müşteriler ({cariCustomers.length})
        </button>
        <button
          onClick={() => { setActiveTab("kurumsal"); setPromiseFilter(""); }}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${activeTab === "kurumsal" && !promiseFilter ? "border-blue-600 text-blue-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}
        >
          Kurumsal ({kurumsalCustomers.length})
        </button>
        <button
          onClick={() => { setActiveTab("perakende"); setPromiseFilter(""); }}
          className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${activeTab === "perakende" && !promiseFilter ? "border-blue-600 text-blue-600" : "border-transparent text-gray-500 hover:text-gray-700"}`}
        >
          Perakende Müşteriler ({perakendeCustomers.length})
        </button>
      </div>

      <div className="bg-white rounded-xl shadow-sm p-4 mb-6 flex flex-col sm:flex-row gap-3 sm:items-center">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Müşteri adı ara..."
          className="w-full sm:w-72 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        {/* Ödeme sözü süzgeci — bildirim açık olmasa da bugün/gecikmiş sözler
            buradan görülür. Sayı sıfırken (ve süzgeç kapalıyken) gizlenir. */}
        {([
          { key: "bugun", label: "Bugün ödeme günü", count: promiseToday.length, active: "border-amber-500 bg-amber-50 text-amber-800" },
          { key: "gecmis", label: "Geciken ödemeler", count: promiseOverdue.length, active: "border-red-500 bg-red-50 text-red-700" },
        ] as const).filter((f) => f.count > 0 || promiseFilter === f.key).map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={promiseFilter === f.key}
            onClick={() => setPromiseFilter((cur) => (cur === f.key ? "" : f.key))}
            className={`px-3 py-2 rounded-lg border text-sm font-medium whitespace-nowrap ${promiseFilter === f.key ? f.active : "border-gray-300 text-gray-600 hover:bg-gray-50"}`}
          >
            {f.label} ({f.count})
          </button>
        ))}
        <div className="relative">
          <button
            onClick={(e) => { e.stopPropagation(); setShowColPicker((v) => !v); }}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 17V7m0 10a2 2 0 01-2 2H5a2 2 0 01-2-2V7a2 2 0 012-2h2a2 2 0 012 2m0 10a2 2 0 002 2h2a2 2 0 002-2M9 7a2 2 0 012-2h2a2 2 0 012 2m0 10V7" />
            </svg>
            Sütunlar
          </button>
          {showColPicker && (
            <ColumnPickerMenu
              onClose={() => setShowColPicker(false)}
              columns={menuColumns}
              visibleCols={visibleCols}
              onToggle={toggleVisible}
              reorderable={reorderable}
              dragColKey={dragColKey}
              onDragStart={setDragColKey}
              onDragOver={handleColDragOver}
              onDrop={commitColDrag}
              onDragEnd={cancelColDrag}
              positionClassName="left-0 w-56"
            />
          )}
        </div>
      </div>

      {loading ? (
        <div className="text-center text-gray-400 py-12">Yükleniyor...</div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-xl shadow-sm p-12 text-center text-gray-400">
          {activeTab === "kurumsal" && !search
            ? "Henüz kurumsal müşteri yok. Bir müşteriyi Düzenle'den \"Kurumsal müşteri\" olarak işaretleyebilirsiniz."
            : "Müşteri bulunamadı."}
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm overflow-clip">
          <StickyScrollX>
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  {orderedColumns.filter((col) => visibleCols[col.key]).map((col) => (
                    <SortTh key={col.key} sortK={col.key} label={col.label} align={col.align} />
                  ))}
                  <th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {sorted.map((c) => (
                  // Ödeme sözü bugün olan müşteri satırı listede göze çarpsın (rozetle aynı amber tonu).
                  <tr key={c.id} className={c.payment_promise_date && promiseOf(c) === "today" ? "bg-amber-50 hover:bg-amber-100" : "hover:bg-gray-50"}>
                    {orderedColumns.filter((col) => visibleCols[col.key]).map((col) => (
                      <td key={col.key} className={`px-4 py-3 whitespace-nowrap ${col.align === "right" ? "text-right" : ""} ${col.key === "name" ? "font-medium text-gray-800" : "text-gray-600"}`}>
                        {col.key === "name" && (c.is_corporate || c.has_cari_activity || c.payment_promise_date ? (
                          // Cari müşteri de detay sayfasına gider: Ödeme Sözü kartı orada.
                          <Link prefetch={false} href={`/admin/customers/${c.id}`} className="text-blue-700 hover:underline">
                            {c.name}
                          </Link>
                        ) : c.name)}
                        {col.key === "name" && c.payment_promise_date && (() => {
                          const st = promiseOf(c);
                          if (st === "fulfilled" || st === "none") return null;
                          const cls = st === "today" ? "bg-red-600 text-white" : st === "overdue" ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-600";
                          const text = st === "today" ? "Bugün ödeme günü" : st === "overdue" ? `Ödeme gecikti: ${formatDayTR(c.payment_promise_date)}` : `Ödeme günü: ${formatDayTR(c.payment_promise_date)}`;
                          return <span className={`ml-2 rounded px-1.5 py-0.5 text-[11px] font-semibold ${cls}`}>{text}</span>;
                        })()}
                        {col.key === "phone" && (c.phone || "-")}
                        {col.key === "order_count" && c.order_count}
                        {col.key === "balance" && (
                          c.balance > 0.009 ? (
                            <span className="text-red-600 font-medium">
                              {formatCurrency(c.balance)} (Borçlu)
                              {c.credit_limit != null && c.balance > c.credit_limit + 0.005 && (
                                <span title={`Cari limiti ${formatCurrency(c.credit_limit)}`} className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">Limit aşıldı</span>
                              )}
                            </span>
                          ) : c.balance < -0.009 ? (
                            <span className="text-green-600 font-medium">{formatCurrency(Math.abs(c.balance))} (Alacaklı)</span>
                          ) : (
                            <span className="text-gray-400">-</span>
                          )
                        )}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-0.5 sm:gap-3 whitespace-nowrap">
                        {canViewOrders && (
                          <button
                            onClick={() => openLedger(c)}
                            title="Cari Hareketleri"
                            aria-label="Cari Hareketleri"
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-gray-600 hover:bg-gray-100 sm:hover:bg-transparent hover:text-gray-900 text-xs font-medium"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3M3.375 19.5h17.25c.621 0 1.125-.504 1.125-1.125V5.625c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v12.75c0 .621.504 1.125 1.125 1.125z" />
                            </svg>
                            <span className="hidden sm:inline">Cari</span>
                          </button>
                        )}
                        {/* Siparişi olmayan müşteride buton görünmez ama yerini korur —
                            yoksa satırlardaki Cari/Düzenle/Sil hizası kayıyordu. */}
                        {canViewOrders && (
                          <button
                            onClick={() => openOrders(c)}
                            title="Siparişler"
                            aria-label="Siparişler"
                            disabled={!(c.order_count > 0)}
                            aria-hidden={c.order_count > 0 ? undefined : true}
                            tabIndex={c.order_count > 0 ? undefined : -1}
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-gray-600 disabled:invisible hover:bg-gray-100 sm:hover:bg-transparent hover:text-gray-900 text-xs font-medium"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3.75 6.75h16.5M3.75 12h16.5M3.75 17.25h16.5" />
                            </svg>
                            <span className="hidden sm:inline">Siparişler</span>
                          </button>
                        )}
                        {canEdit && (
                          <button
                            onClick={() => openEdit(c)}
                            title="Düzenle"
                            aria-label="Düzenle"
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-blue-600 hover:bg-blue-50 sm:hover:bg-transparent hover:text-blue-800 text-xs font-medium"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.5 19.5H4.5" />
                            </svg>
                            <span className="hidden sm:inline">Düzenle</span>
                          </button>
                        )}
                        {canDelete && (
                          <button
                            onClick={() => handleDelete(c.id)}
                            title="Sil"
                            aria-label="Sil"
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-red-500 hover:bg-red-50 sm:hover:bg-transparent hover:text-red-700 text-xs font-medium"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                            </svg>
                            <span className="hidden sm:inline">Sil</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </StickyScrollX>
        </div>
      )}

      {showForm && (
        <div ref={showFormDialog} role="dialog" aria-modal="true" aria-label="Müşteri Formu" className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
            <h2 className="text-xl font-bold text-gray-800 mb-4">
              {editItem ? "Müşteri Düzenle" : "Yeni Müşteri Ekle"}
            </h2>

            <div className="space-y-4 mb-5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Müşteri Adı</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ad Soyad"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Telefon</label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="0555 000 00 00"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Cari Limiti <span className="font-normal text-gray-400">(opsiyonel)</span>
                </label>
                {canManageBalance ? (
                  <TRNumberInput
                    value={creditLimit}
                    onChange={setCreditLimit}
                    placeholder="Limit yok"
                    className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                ) : (
                  <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-gray-500">{creditLimit ? formatCurrency(Number(creditLimit)) : "Limit yok"}</div>
                )}
                <p className="mt-1 text-xs text-gray-500">
                  Borç bu tutarı geçecekse sipariş ve kapatma ekranında uyarı çıkar; kayıt engellenmez.
                  {!canManageBalance && " Değiştirmek için Cari Bakiye Yönetimi izni gerekir."}
                </p>
              </div>
              <label className="flex items-start gap-2 text-sm text-gray-700">
                <input
                  type="checkbox"
                  checked={isCorporate}
                  onChange={(e) => setIsCorporate(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-gray-300"
                />
                <span>
                  <span className="font-medium">Kurumsal müşteri</span>
                  <span className="block text-xs text-gray-500">Filo, galeri, kurum… Firma sayfası ve araç listesi açılır.</span>
                </span>
              </label>
              {isCorporate && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Yetkili Kişi <span className="font-normal text-gray-400">(opsiyonel)</span></label>
                    <input
                      type="text"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                      maxLength={100}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Kurumsal İndirim (%) <span className="font-normal text-gray-400">(opsiyonel)</span></label>
                    {canManageBalance ? (
                      <TRNumberInput
                        value={discountRate}
                        onChange={setDiscountRate}
                        placeholder="İndirim yok"
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    ) : (
                      <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-gray-500">{discountRate ? `%${discountRate}` : "İndirim yok"}</div>
                    )}
                    <p className="mt-1 text-xs text-gray-500">Ödeme Al &amp; Kapat&apos;ta tutar bu oranla indirimli gelir.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Vergi No <span className="font-normal text-gray-400">(opsiyonel)</span></label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={taxNo}
                      onChange={(e) => setTaxNo(e.target.value)}
                      maxLength={20}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setShowForm(false)}
                className="flex-1 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50"
              >
                İptal
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-2.5 rounded-lg transition-colors"
              >
                {saving ? "Kaydediliyor..." : "Kaydet"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Siparişler Modal */}
      {ordersModalCustomer && (
        <div ref={ordersModalCustomerDialog} role="dialog" aria-modal="true" aria-label="Müşteri Siparişleri" className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-bold text-gray-800">{ordersModalCustomer.name} — Siparişler</h2>
                {ordersModalCustomer.phone && <p className="text-xs text-gray-400 mt-0.5">{ordersModalCustomer.phone}</p>}
              </div>
              <button aria-label="Kapat" onClick={() => setOrdersModalCustomer(null)} className="-m-2 rounded-lg p-2 text-gray-400 hover:text-gray-600">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {ordersLoading ? (
              <div className="py-8 text-center text-gray-400 text-sm">Yükleniyor...</div>
            ) : customerOrders.length === 0 ? (
              <div className="py-8 text-center text-gray-400 text-sm">Bu müşteriye ait sipariş bulunamadı.</div>
            ) : (
              <div className="overflow-x-auto border border-gray-100 rounded-lg">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Sipariş No</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tarih</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Plaka</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tutar</th>
                      <th className="text-center px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Durum</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {customerOrders.map((o) => (
                      <tr key={o.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 font-mono font-semibold text-gray-800 whitespace-nowrap">{o.custom_order_no || `#${o.id}`}</td>
                        <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{formatDate(o.created_at)}</td>
                        <td className="px-3 py-2 font-mono text-gray-700 whitespace-nowrap">{o.plate || "—"}</td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          {formatCurrency(Number((o.paid_amount ?? o.total_amount) || 0))}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${o.status === "TAMAMLANDI" ? "bg-green-100 text-green-700" : "bg-yellow-100 text-yellow-700"}`}>
                            {o.status === "TAMAMLANDI" ? "Tamamlandı" : "Beklemede"}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <Link prefetch={false} href={`/admin/orders/${o.id}`} className="text-blue-600 hover:text-blue-800 text-xs font-medium">
                            Detay →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <button onClick={() => setOrdersModalCustomer(null)}
              className="w-full mt-5 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50">
              Kapat
            </button>
          </div>
        </div>
      )}

      {/* Cari Hareketleri Modal */}
      {ledgerModalCustomer && (
        <div ref={ledgerModalCustomerDialog} role="dialog" aria-modal="true" aria-label="Cari Hareketleri" className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-6xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between mb-5">
              <div>
                <h2 className="text-xl font-bold text-gray-800">{ledgerModalCustomer.name} — Cari Hareketleri</h2>
                <p className={`text-sm font-medium mt-0.5 ${ledgerBalance > 0.009 ? "text-red-600" : ledgerBalance < -0.009 ? "text-green-600" : "text-gray-500"}`}>
                  Bakiye: {formatCurrency(Math.abs(ledgerBalance))} {ledgerBalance > 0.009 ? "(Borçlu)" : ledgerBalance < -0.009 ? "(Alacaklı)" : ""}
                </p>
              </div>
              <button aria-label="Kapat" onClick={() => setLedgerModalCustomer(null)} className="-m-2 rounded-lg p-2 text-gray-400 hover:text-gray-600">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              {canManageBalance && (
                <button
                  onClick={() => openPaymentModal(ledgerModalCustomer)}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2 rounded-lg text-sm transition-colors"
                >
                  Tahsilat Al / Borç Ekle
                </button>
              )}
              <Link
                prefetch={false}
                href={`/admin/customers/${ledgerModalCustomer.id}/ekstre`}
                className="border border-gray-300 text-gray-700 hover:bg-gray-50 font-medium px-4 py-2 rounded-lg text-sm transition-colors"
              >
                Aylık Ekstre
              </Link>
            </div>

            {ledgerLoading ? (
              <div className="py-8 text-center text-gray-400 text-sm">Yükleniyor...</div>
            ) : ledgerEntries.length === 0 ? (
              <div className="py-8 text-center text-gray-400 text-sm">Cari hareket bulunamadı.</div>
            ) : (
              <div className="overflow-x-auto border border-gray-100 rounded-lg">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b border-gray-200">
                    <tr>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tarih</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Sipariş No</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Plaka</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Hizmet / Açıklama</th>
                      <th className="text-left px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Ürün</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Tutar</th>
                      <th className="text-right px-3 py-2 font-medium text-gray-600 whitespace-nowrap">Bakiye</th>
                      {canManageBalance && <th className="px-3 py-2"></th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {ledgerEntries.map((e) => (
                      <tr key={e.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 text-gray-600 whitespace-nowrap align-top">{formatDate(e.entry_date)}</td>
                        <td className="px-3 py-2 text-gray-700 whitespace-nowrap align-top">
                          {e.entry_type === "SIPARIS"
                            ? <Link prefetch={false} href={`/admin/orders/${e.order_id}`} className="text-blue-600 hover:text-blue-800">{e.order_custom_order_no || `#${e.order_id}`}</Link>
                            : "—"}
                        </td>
                        <td className="px-3 py-2 text-gray-700 whitespace-nowrap align-top">
                          {e.entry_type === "SIPARIS" ? (e.order_plate || "—") : "—"}
                        </td>
                        <td className="px-3 py-2 text-gray-700 align-top">
                          {e.entry_type === "SIPARIS" ? (
                            <div className="space-y-0.5">
                              {(e.order_lines || []).map((l, i) => (
                                <div key={i} className="text-xs text-gray-700 whitespace-nowrap">
                                  {l.name}{l.quantity > 1 && <span className="text-gray-400"> ×{l.quantity}</span>}
                                </div>
                              ))}
                              {e.order_notes && (
                                <div className="text-xs text-yellow-700 italic">Not: {e.order_notes}</div>
                              )}
                            </div>
                          ) : (
                            <span className="whitespace-nowrap">
                              {e.note || (e.direction === -1 ? `Tahsilat${e.payment_type ? ` (${e.payment_type})` : ""}` : "Borç")}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-gray-700 align-top">
                          {e.entry_type === "SIPARIS" ? (
                            <div className="space-y-0.5">
                              {(e.order_lines || []).map((l, i) => (
                                <div key={i} className="text-xs text-gray-500 whitespace-nowrap">
                                  {l.size_desc
                                    ? `${l.size_desc}${l.supplier ? ` (${l.supplier})` : ""}`
                                    : (l.supplier || "—")}
                                </div>
                              ))}
                            </div>
                          ) : "—"}
                        </td>
                        <td className={`px-3 py-2 text-right font-medium align-top ${e.direction === 1 ? "text-red-600" : "text-green-600"}`}>
                          <div className="whitespace-nowrap">{e.direction === 1 ? "+" : "-"}{formatCurrency(e.amount)}</div>
                          {e.entry_type === "SIPARIS" && e.order_total_amount != null && e.order_paid_amount != null && e.order_paid_amount !== e.order_total_amount && (
                            <div className="text-[11px] font-normal text-orange-600 whitespace-nowrap mt-0.5">
                              Sipariş: {formatCurrency(e.order_total_amount)} / Alınan: {formatCurrency(e.order_paid_amount)}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap align-top">{formatCurrency(e.running_balance)}</td>
                        {canManageBalance && (
                          <td className="px-3 py-2 text-right whitespace-nowrap align-top">
                            {e.entry_type === "MANUEL" && (
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  onClick={() => openEditEntry(ledgerModalCustomer, e)}
                                  disabled={deletingEntryId === e.id}
                                  title="Düzenle"
                                  aria-label="Düzenle"
                                  className="text-blue-600 hover:text-blue-800 disabled:opacity-40 text-xs font-medium"
                                >
                                  Düzenle
                                </button>
                                <button
                                  onClick={() => handleDeleteEntry(ledgerModalCustomer.id, e.id)}
                                  disabled={deletingEntryId === e.id}
                                  title="Sil"
                                  aria-label="Sil"
                                  className="text-red-500 hover:text-red-700 disabled:opacity-40 text-xs font-medium"
                                >
                                  {deletingEntryId === e.id ? "Siliniyor..." : "Sil"}
                                </button>
                              </div>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <button onClick={() => setLedgerModalCustomer(null)}
              className="w-full mt-5 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50">
              Kapat
            </button>
          </div>
        </div>
      )}

      {/* Tahsilat Al / Borç Ekle Modal */}
      {paymentModalCustomer && (
        <div ref={paymentModalCustomerDialog} role="dialog" aria-modal="true" aria-label="Tahsilat / Borç" className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm">
            <h2 className="text-xl font-bold text-gray-800 mb-4">
              {paymentModalCustomer.name}{editingEntryId !== null ? " — Hareketi Düzenle" : ""}
            </h2>

            <div className="space-y-4 mb-5">
              <div className="flex gap-2">
                <button
                  onClick={() => setPaymentDirection(-1)}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border ${paymentDirection === -1 ? "bg-green-600 text-white border-green-600" : "border-gray-300 text-gray-700"}`}
                >
                  Tahsilat Al
                </button>
                <button
                  onClick={() => setPaymentDirection(1)}
                  className={`flex-1 py-2 rounded-lg text-sm font-medium border ${paymentDirection === 1 ? "bg-red-600 text-white border-red-600" : "border-gray-300 text-gray-700"}`}
                >
                  Borç Ekle
                </button>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tutar</label>
                <TRNumberInput
                  value={paymentAmount}
                  onChange={setPaymentAmount}
                  placeholder="0.00"
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              {paymentDirection === -1 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Ödeme Şekli</label>
                  <div className="flex gap-2">
                    <select
                      value={paymentTypeBase}
                      onChange={(e) => {
                        const next = e.target.value;
                        if (next === "Mail Order") {
                          setPaymentType(mailOrderSupplier ? `${mailOrderSupplier}${MAIL_ORDER_SUFFIX}` : "Mail Order");
                        } else {
                          setPaymentType(next);
                        }
                      }}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="">Seçiniz</option>
                      {/* Düzenlenen kayıt, Genel Ayarlar'dan sonradan kaldırılmış/
                          yeniden adlandırılmış bir ödeme şekliyle oluşturulmuş
                          olabilir — mevcut listede yoksa seçili değer görünmez
                          olmasın diye (ve yanlışlıkla başka bir tipe değiştirilip
                          kaydedilmesin diye) en üste eklenir. */}
                      {paymentType && !isMailOrderPayment && !paymentOptions.includes(paymentType) && (
                        <option value={paymentType}>{paymentType} (artık listede yok)</option>
                      )}
                      {paymentOptions.map((opt) => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                    {paymentTypeBase === "Mail Order" && (
                      <select
                        value={mailOrderSupplier}
                        onChange={(e) => setPaymentType(e.target.value ? `${e.target.value}${MAIL_ORDER_SUFFIX}` : "Mail Order")}
                        className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      >
                        <option value="">Tedarikçi seç...</option>
                        {supplierOptions.map((s) => (
                          <option key={s} value={s}>{s}</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>
              )}
              {paymentDirection === -1 && paymentType === "Nakit" && kasaOptions.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Kasa</label>
                  <KasaSelect
                    value={paymentKasaId}
                    onChange={setPaymentKasaId}
                    kasaOptions={kasaOptions}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Tarih</label>
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Açıklama (opsiyonel)</label>
                <input
                  type="text"
                  value={paymentNote}
                  onChange={(e) => setPaymentNote(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setPaymentModalCustomer(null)}
                className="flex-1 border border-gray-300 text-gray-700 font-medium py-2.5 rounded-lg hover:bg-gray-50"
              >
                İptal
              </button>
              <button
                onClick={submitPayment}
                disabled={savingPayment}
                className="flex-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold py-2.5 rounded-lg transition-colors"
              >
                {savingPayment ? "Kaydediliyor..." : "Kaydet"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
