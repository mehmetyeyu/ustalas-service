"use client";

import PlateLink from "@/components/PlateLink";
import { useEffect, useMemo, useState, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatDate, formatCurrency } from "@/lib/format";
import { parseOrderRows, chunk, type ParsedOrder } from "@/lib/ordersExcel";
import { Tooltip } from "@/components/Tooltip";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { useDebouncedValue } from "@/hooks/useDebounce";
import { flatPaymentOptions } from "@/lib/paymentTypes";
import { CARI_SETTLED_LABEL } from "@/lib/cariStatus";
import { useViewGuard, usePermission, useAuth } from "../AuthContext";
import { useQueryClient } from "@tanstack/react-query";
import { useServices, useSuppliers, useOrderPaymentTypes, invalidateAfter } from "@/lib/queries";
import { useColumnPrefs } from "@/hooks/useColumnPrefs";
import { ColumnPickerMenu } from "@/components/ColumnPickerMenu";
import { useDialog } from "@/lib/useDialog";
import { StickyScrollX } from "@/components/StickyScrollX";
import { DEFAULT_ORDER_LINE_DISPLAY, formatOrderLine, type OrderLineField } from "@/lib/orderLineDisplay";
import { ORDERS_LIST_STATE_KEY } from "@/lib/ordersListState";

const IMPORT_BATCH_SIZE = 20;

// Genel Ayarlar'daki ödeme şekilleri fetch edilene kadar (veya fetch
// başarısız olursa) kullanılacak varsayılan — DB'deki app_settings
// varsayılanıyla aynı.
const DEFAULT_PAYMENT_TYPES = ["Nakit", "POS", "Cari", "Fatura Edildi.", "Garanti Hesap", "Nazım Hesap", "Sait Hesap", "Mail Order"];

// Filtrele modalındaki Yapılan İşlem/Tedarikçi/Ödeme Şekli alanları için:
// bilinen bir listeden checkbox'larla birden fazla değer seçilebilen dropdown.
// Modal kendi içinde kaydırıldığından (overflow-y-auto), liste modalın DOM
// hiyerarşisi içinde absolute konumlanırsa modal sınırında kırpılır — bunun
// yerine document.body'e portal ile taşınır, konumu (yukarı/aşağı dahil)
// butonun ekran koordinatlarına göre hesaplanır (bkz. src/app/page.tsx'teki
// aynı desenle çözülmüş SearchableCombobox).
const DROPDOWN_MAX_HEIGHT = 224;

function MultiSelectDropdown({
  options, selected, onChange, placeholder, loading,
}: {
  options: string[];
  selected: string[];
  onChange: (vals: string[]) => void;
  placeholder?: string;
  // Seçenekler henüz geliyor (modal açılınca çekilir) — "Kayıt yok" yerine.
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ left: number; width: number; top: number | null; bottom: number | null }>({ left: 0, width: 0, top: null, bottom: null });
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (
        containerRef.current && !containerRef.current.contains(e.target as Node) &&
        !(e.target as HTMLElement).closest("[data-multiselect-list]")
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  // Açık listede Escape yalnızca listeyi kapatır (Filtrele penceresi açık
  // kalır) — capture aşamasında, pencerenin Escape dinleyicisinden önce.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function updateRect() {
      if (!buttonRef.current) return;
      const r = buttonRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - r.bottom;
      const spaceAbove = r.top;
      const openUp = spaceBelow < DROPDOWN_MAX_HEIGHT && spaceAbove > spaceBelow;
      setRect({
        left: r.left,
        width: r.width,
        top: openUp ? null : r.bottom + 4,
        bottom: openUp ? window.innerHeight - r.top + 4 : null,
      });
    }
    updateRect();
    window.addEventListener("scroll", updateRect, true);
    window.addEventListener("resize", updateRect);
    return () => {
      window.removeEventListener("scroll", updateRect, true);
      window.removeEventListener("resize", updateRect);
    };
  }, [open]);

  function toggle(opt: string) {
    onChange(selected.includes(opt) ? selected.filter((s) => s !== opt) : [...selected, opt]);
  }

  const summary = selected.length === 0
    ? (placeholder ?? "Tümü")
    : selected.length === 1
      ? selected[0]
      : `${selected.length} seçili`;

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-left flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        <span className={`truncate ${selected.length === 0 ? "text-gray-400" : "text-gray-800"}`}>{summary}</span>
        <svg className={`w-4 h-4 text-gray-400 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && typeof document !== "undefined" && createPortal(
        <div
          data-multiselect-list
          style={{
            position: "fixed", left: rect.left, width: rect.width,
            top: rect.top ?? undefined, bottom: rect.bottom ?? undefined,
            maxHeight: DROPDOWN_MAX_HEIGHT,
          }}
          className="z-50 bg-white border border-gray-200 rounded-lg shadow-lg overflow-y-auto p-1"
        >
          {selected.length > 0 && (
            <button
              type="button"
              onClick={() => onChange([])}
              className="w-full text-left px-2 py-1.5 text-xs text-gray-400 hover:text-gray-700"
            >
              Seçimi temizle
            </button>
          )}
          {options.length === 0 && loading ? (
            <div className="px-2 py-1.5 text-sm text-gray-400">Yükleniyor…</div>
          ) : options.length === 0 ? (
            <div className="px-2 py-1.5 text-sm text-gray-400">Kayıt yok</div>
          ) : options.map((opt) => (
            <label key={opt} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-gray-50 cursor-pointer text-sm text-gray-700">
              <input
                type="checkbox"
                checked={selected.includes(opt)}
                onChange={() => toggle(opt)}
                className="w-4 h-4 accent-blue-500"
              />
              {opt}
            </label>
          ))}
        </div>,
        document.body
      )}
    </div>
  );
}

// Her sütunun sıralama anahtarı/hizası/iskelet genişliği/hücre içeriği TEK
// bir yerde tanımlanır (Ürün Kataloğu'ndaki aynı desen, bkz. o dosyadaki
// BatchColumnDef) — başlık, iskelet ve gövde hücresi hep aynı tanımdan
// üretilir. Sadece başlık (SortTh, sıralama oku için sortKey/sortDir state'ine
// ihtiyaç duyar) component içinde kalır; bu dizi modül seviyesinde kalabilir
// çünkü cell/tdClassName sadece kendi satırından (r) veri okur.
interface OrderColumnDef {
  key: SortKey;
  label: string;
  defaultVisible: boolean;
  align?: "right";
  narrow?: boolean;
  skeletonWidth: string;
  tdClassName: string | ((r: OrderRow) => string);
  title?: (r: OrderRow) => string | undefined;
  cell: (r: OrderRow, ctx: OrderCellContext) => ReactNode;
}

// Hücrelerin satır dışında ihtiyaç duyduğu firma ayarları.
interface OrderCellContext {
  lineDisplay: readonly OrderLineField[];
}

const COLUMNS: OrderColumnDef[] = [
  {
    key: "order_no", label: "Sipariş No", defaultVisible: true, narrow: true, skeletonWidth: "w-10",
    tdClassName: "px-2 py-3 whitespace-nowrap",
    // custom_order_no doluysa (bkz. database/schema.sql — firma Genel
    // Ayarlar'dan elle numara girişini açtıysa) o gösterilir, aksi halde
    // hep otomatik #id — eski siparişlerde bu alan boş olduğundan görünüm
    // hiç değişmez.
    //
    // prefetch={false}: Next.js production'da ekranda görünen her Link'i
    // arka planda önceden yükler; /admin/orders/[id] dinamik olduğundan her
    // ön yükleme sunucuda bir fonksiyon çağrısı (+ middleware auth sorgusu)
    // demek. 20 satırlık liste tıklanmadan ~40 çağrı üretiyordu — Vercel
    // Observability'de bu sayfa, açıldığından ~10 kat fazla çağrılıp toplam
    // Active CPU'nun ~%35-40'ını tek başına harcıyordu (2026-10-16). Dinamik
    // href'li tüm Link'ler (müşteri ekstresi, kasa, ürün hareketleri,
    // /?product=, /?copyFrom=) aynı sebeple prefetch={false}.
    cell: (r) => (
      <Link prefetch={false} href={`/admin/orders/${r.id}`} className="font-mono font-semibold text-blue-600 hover:text-blue-800">
        {r.custom_order_no || `#${r.id}`}
      </Link>
    ),
  },
  {
    key: "date", label: "Tarih", defaultVisible: true, skeletonWidth: "w-16",
    tdClassName: "px-4 py-3 text-gray-500 whitespace-nowrap",
    cell: (r) => formatDate(r.created_at),
  },
  {
    key: "customer_name", label: "Müşteri", defaultVisible: true, skeletonWidth: "w-28",
    // Uzun şirket unvanları sütunu genişletip diğer sütunları sağdaki sabit
    // Statü sütununun altına itiyordu — Açıklama gibi sınırlı, tam ad title'da.
    tdClassName: "px-4 py-3 text-gray-700 whitespace-nowrap max-w-[16rem] truncate",
    title: (r) => r.customer_name || undefined,
    cell: (r) => r.customer_name || "-",
  },
  {
    key: "plate", label: "Plaka", defaultVisible: true, skeletonWidth: "w-16",
    tdClassName: "px-4 py-3 font-mono font-semibold text-gray-800 whitespace-nowrap",
    // v2: plaka rozeti — eski görünümde span stilsiz kalır, görünüm değişmez.
    cell: (r) => r.plate ? (
      <PlateLink plate={r.plate} className="v2:inline-block v2:rounded-md v2:border v2:border-v2-line-strong v2:bg-v2-surface-2 v2:px-2 v2:py-0.5 v2:text-[13px] v2:font-medium" />
    ) : "—",
  },
  {
    key: "service_name", label: "Yapılan İşlem", defaultVisible: true, skeletonWidth: "w-24",
    tdClassName: "px-4 py-3 text-gray-700 whitespace-nowrap",
    // v2: işlemin altında ürün bilgisi (taslaktaki iki satırlı hücre) — hangi
    // alanların hangi sırayla görüneceği firma ayarı (Genel Ayarlar > Sipariş
    // Listesi, bkz. src/lib/orderLineDisplay.ts). Eski görünümde gizli.
    cell: (r, ctx) => {
      const line = formatOrderLine(r, ctx.lineDisplay);
      return (
        <>
          {r.service_name || "-"}
          {line && <span className="hidden v2:block text-xs text-v2-fg-subtle">{line}</span>}
        </>
      );
    },
  },
  {
    key: "supplier", label: "Tedarikçi", defaultVisible: true, skeletonWidth: "w-20",
    tdClassName: "px-4 py-3 text-gray-600 whitespace-nowrap",
    cell: (r) => r.supplier || "-",
  },
  {
    key: "stock_code", label: "Stok Kodu", defaultVisible: false, skeletonWidth: "w-16",
    tdClassName: "px-4 py-3 text-gray-500 whitespace-nowrap",
    cell: (r) => r.stock_code || "-",
  },
  {
    key: "size_desc", label: "Ebat/Ürün", defaultVisible: false, skeletonWidth: "w-28",
    tdClassName: "px-4 py-3 text-gray-500 whitespace-nowrap",
    cell: (r) => r.size_desc || "-",
  },
  {
    key: "brand", label: "Marka", defaultVisible: false, skeletonWidth: "w-16",
    tdClassName: "px-4 py-3 text-gray-500 whitespace-nowrap",
    cell: (r) => r.brand || "-",
  },
  {
    key: "model_name", label: "Model", defaultVisible: false, skeletonWidth: "w-20",
    tdClassName: "px-4 py-3 text-gray-500 whitespace-nowrap",
    cell: (r) => r.model_name || "-",
  },
  {
    key: "quantity", label: "Adet", defaultVisible: true, align: "right", skeletonWidth: "w-6",
    tdClassName: "px-4 py-3 text-right text-gray-600",
    cell: (r) => r.quantity ?? "-",
  },
  {
    key: "unit_price", label: "Tutar", defaultVisible: true, align: "right", skeletonWidth: "w-14",
    tdClassName: "px-4 py-3 text-right font-semibold text-gray-800 whitespace-nowrap",
    cell: (r) => formatCurrency(Number(r.unit_price || 0)),
  },
  {
    key: "cost_price", label: "Maliyet", defaultVisible: false, align: "right", skeletonWidth: "w-14",
    tdClassName: "px-4 py-3 text-right text-gray-500 whitespace-nowrap",
    cell: (r) => formatCurrency(Number(r.cost_price || 0)),
  },
  {
    key: "kar", label: "Kar", defaultVisible: false, align: "right", skeletonWidth: "w-14",
    tdClassName: (r) => {
      const kar = Number(r.unit_price || 0) - Number(r.cost_price || 0);
      return `px-4 py-3 text-right font-medium whitespace-nowrap ${kar >= 0 ? "text-green-600" : "text-red-500"}`;
    },
    cell: (r) => formatCurrency(Number(r.unit_price || 0) - Number(r.cost_price || 0)),
  },
  {
    key: "payment_type", label: "Ödeme Şekli", defaultVisible: true, skeletonWidth: "w-20",
    tdClassName: "px-4 py-3 text-gray-600 whitespace-nowrap",
    // v2: ödeme şekli rozet olarak (açık cari vurgulu) — eski görünümde
    // span stilsiz kalır.
    cell: (r) => {
      const text =
        r.payment_type === "Cari" && r.cari_settled
          ? r.cari_paid_via || CARI_SETTLED_LABEL
          : r.payment_type === "Cari" && r.cari_remaining_amount != null
          ? `Cari (${formatCurrency(r.cari_remaining_amount)} kaldı)`
          : r.cari_open_amount != null
          ? `${r.payment_type} (${formatCurrency(r.cari_open_amount)} cari kaldı)`
          : r.payment_type || "-";
      if (!r.payment_type) return text;
      const openCari = (r.payment_type === "Cari" && !r.cari_settled) || r.cari_open_amount != null;
      return (
        <span className={`v2:inline-block v2:rounded-md v2:px-2 v2:py-0.5 v2:text-xs ${openCari ? "v2:bg-v2-info-bg v2:text-v2-info-fg v2:font-semibold" : "v2:bg-v2-muted v2:text-v2-fg v2:font-medium"}`}>
          {text}
        </span>
      );
    },
  },
  {
    key: "notes", label: "Açıklama", defaultVisible: true, skeletonWidth: "w-32",
    tdClassName: "px-4 py-3 text-gray-500 max-w-xs truncate",
    title: (r) => r.notes || undefined,
    cell: (r) => r.notes || "-",
  },
  {
    key: "payment_note", label: "Ödeme Notu", defaultVisible: false, skeletonWidth: "w-32",
    tdClassName: "px-4 py-3 text-gray-500 max-w-xs truncate",
    title: (r) => r.payment_note || undefined,
    cell: (r) => r.payment_note || "-",
  },
];

const SKELETON_ROWS = 8;

// Yeni görünüm araç çubuğundaki tek tıkla tarih seçimi — değerler Filtrele
// modalındaki Tarih seçimiyle aynı (bkz. getDateRange).
const DATE_PRESETS = [
  { value: "bugun", label: "Bugün" },
  { value: "bu_hafta", label: "Bu Hafta" },
  { value: "bu_ay", label: "Bu Ay" },
  { value: "", label: "Tümü" },
] as const;

const DATE_FILTER_LABEL: Record<string, string> = {
  bugun: "Bugün", bu_hafta: "Bu hafta", bu_ay: "Bu ay", ozel: "Seçili aralık", "": "Tüm zamanlar",
};

// Yeni görünümün özet kartları — eski görünümdeki tek satırlık özet kutusuyla
// aynı veriler (aktif filtrelere göre /api/orders GET'ten), artı sipariş ve
// bekleyen sipariş sayısı. "Bekleyen" kartı tıklanınca Statü filtresini
// Beklemede'ye çevirir (tekrar tıklayınca kaldırır).
function OrdersKpiCards(props: {
  loading: boolean;
  totalAmount: number;
  totalKar: number;
  orderCount: number;
  pendingCount: number;
  dateFilter: string;
  workingDaySpan: number;
  workingHoursConfigured: boolean;
  avgDailyAmount: number;
  avgDailyKar: number;
  pendingActive: boolean;
  onTogglePending: () => void;
}) {
  const { loading, totalAmount, totalKar, workingDaySpan } = props;
  const card = "flex min-w-0 flex-col gap-1.5 rounded-xl border border-v2-line bg-v2-surface px-4 py-4 text-left sm:px-5";
  const label = "text-[13px] font-medium text-v2-fg-muted";
  const value = "text-xl sm:text-[26px] font-semibold leading-tight tracking-tight tabular-nums";
  const sub = "text-xs text-v2-fg-muted";
  const skeleton = <div className="h-8 w-32 animate-pulse rounded bg-v2-muted" />;
  const karPct = totalAmount > 0 ? (totalKar / totalAmount) * 100 : null;

  return (
    <section aria-label="Özet" className="mb-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
      <div className={card}>
        <span className={label}>Toplam Tutar</span>
        {loading ? skeleton : <span className={`${value} text-v2-fg`}>{formatCurrency(totalAmount)}</span>}
        <span className={sub}>
          {DATE_FILTER_LABEL[props.dateFilter] ?? "Seçili aralık"}
          {!loading && ` · ${props.orderCount} sipariş`}
        </span>
      </div>
      <div className={card}>
        <span className={label}>Kâr</span>
        {loading ? skeleton : (
          <span className={`${value} ${totalKar >= 0 ? "text-v2-success-fg" : "text-v2-danger-fg"}`}>{formatCurrency(totalKar)}</span>
        )}
        <span className={sub}>
          {!loading && karPct != null ? `Tutarın %${karPct.toLocaleString("tr-TR", { maximumFractionDigits: 1 })}'i` : "\u00a0"}
        </span>
      </div>
      <div className={card}>
        <span className={label}>Ort. Günlük Tutar</span>
        {loading ? skeleton : workingDaySpan > 0 ? (
          <span className={`${value} text-v2-fg`}>{formatCurrency(props.avgDailyAmount)}</span>
        ) : (
          <span className={`${value} text-v2-fg-subtle`}>—</span>
        )}
        {!loading && workingDaySpan > 0 ? (
          <span className={sub}>
            {workingDaySpan} çalışma günü · kâr{" "}
            <span className={props.avgDailyKar >= 0 ? "text-v2-success-fg" : "text-v2-danger-fg"}>{formatCurrency(props.avgDailyKar)}</span>
          </span>
        ) : !loading && !props.workingHoursConfigured ? (
          <Link href="/admin/appointments/ayarlar" className="text-xs font-medium text-v2-link hover:underline">
            Hesaplamak için çalışma saatlerini girin
          </Link>
        ) : (
          <span className={sub}>Çalışma günlerine göre</span>
        )}
      </div>
      <button
        type="button"
        onClick={props.onTogglePending}
        aria-pressed={props.pendingActive}
        title={props.pendingActive ? "Statü filtresini kaldır" : "Sadece bekleyen siparişleri göster"}
        className={`${card} transition-colors hover:border-v2-line-strong ${props.pendingActive ? "ring-2 ring-v2-primary/40" : ""}`}
      >
        <span className={label}>Bekleyen</span>
        {loading ? skeleton : (
          <span className={`${value} ${props.pendingCount > 0 ? "text-v2-warning-fg" : "text-v2-fg"}`}>{props.pendingCount} sipariş</span>
        )}
        <span className={sub}>{props.pendingActive ? "Filtre uygulandı · kaldırmak için tıklayın" : "Ödemesi alınmamış"}</span>
      </button>
    </section>
  );
}

interface OrderRow {
  id: number;
  custom_order_no: string | null;
  plate: string | null;
  customer_name: string | null;
  notes: string | null;
  payment_note: string | null;
  payment_type: string | null;
  status: "BEKLEMEDE" | "TAMAMLANDI";
  created_at: string;
  line_id: number | null;
  service_name: string | null;
  supplier: string | null;
  stock_code: string | null;
  size_desc: string | null;
  brand: string | null;
  model_name: string | null;
  quantity: number | null;
  unit_price: number | null;
  cost_price: number | null;
  has_split_payment: boolean;
  // Toplu "Ödeme Şeklini Değiştir" için seçilebilirlik koşulu — sadece "Ödeme
  // Al & Kapat" ile gerçekten kapatılmış (order_payments'ta satırı olan)
  // siparişler seçilebilir (bkz. visibleSelectableIds ve bulk-payment-type route).
  has_payment_record: boolean;
  // FIFO Cari uzlaşma sonucu — bkz. /api/orders GET. Sadece payment_type
  // "Cari" olan satırlar için anlamlı; müşterinin sonraki bir ödemesi
  // (parçalı/toplu, en eski borçtan başlayarak) bu siparişin borcunu
  // kapatmışsa true. cari_remaining_amount, KISMEN ödenmiş siparişlerde
  // (borcun bir kısmı düşmüş ama tamamı değil) kalan tutarı taşır, aksi
  // halde null.
  cari_settled: boolean;
  cari_remaining_amount: number | null;
  // Sadece cari_settled=true iken dolu — bu siparişin borcuna katkıda
  // bulunan ödeme(ler)in yöntemi (tek yöntemse o, birden fazla farklı
  // yöntem karıştıysa "Karışık").
  cari_paid_via: string | null;
  // Parçalı ödenmiş ("Karışık") siparişin hâlâ açık cari tutarı, yoksa null.
  cari_open_amount: number | null;
}

// Cari borcuna tahsilat düşmüş (kısmen/tamamen) sipariş — toplu ödeme şekli
// aracına alınmaz (bkz. bulk-payment-type route'u, birebir aynı kural).
function cariPaidIn(r: OrderRow): boolean {
  return r.cari_settled || r.cari_remaining_amount != null;
}

function toLocalDate(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul" }).format(d);
}

const TODAY = toLocalDate(new Date());

type SortKey = "order_no" | "date" | "customer_name" | "plate" | "service_name" | "supplier"
  | "stock_code" | "size_desc" | "brand" | "model_name" | "quantity" | "unit_price" | "cost_price" | "kar" | "payment_type" | "notes" | "payment_note" | "status";
type SortDir = "asc" | "desc";

function getDateRange(filter: string): { dateFrom: string; dateTo: string } {
  const now = new Date();
  if (filter === "bugun") return { dateFrom: TODAY, dateTo: TODAY };
  if (filter === "bu_hafta") {
    const day = now.getDay() || 7;
    const mon = new Date(now);
    mon.setDate(now.getDate() - day + 1);
    return { dateFrom: toLocalDate(mon), dateTo: TODAY };
  }
  if (filter === "bu_ay") {
    const localNow = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Istanbul" }));
    return {
      dateFrom: `${localNow.getFullYear()}-${String(localNow.getMonth() + 1).padStart(2, "0")}-01`,
      dateTo: TODAY,
    };
  }
  return { dateFrom: "", dateTo: "" };
}

// Sayfalama nedeniyle tüm filtreler (Statü/Tarih dahil) sunucuda uygulanır
// (bkz. /api/orders, fetchOrders) — bu alanlar birbiriyle VE mantığıyla
// birleşir; ayrı "Ara" kutusu (search) ise kendi içinde VEYA arar.
// Yapılan İşlem/Tedarikçi, bilinen (katalogdaki) değerlerden çoklu seçim
// olduğu için dizi — sunucuda birbirleriyle VEYA, diğer filtrelerle VE ile
// birleşir (bkz. /api/orders: `s.name = ANY(...)`).
interface FieldFilters {
  customer_name: string;
  plate: string;
  service_name: string[];
  supplier: string[];
  stock_code: string;
  size_desc: string;
  brand: string;
  model_name: string;
  payment_type: string[];
}
const EMPTY_FIELD_FILTERS: FieldFilters = {
  customer_name: "", plate: "", service_name: [], supplier: [], stock_code: "", size_desc: "", brand: "", model_name: "", payment_type: [],
};

// Liste durumu: 3. sayfadan bir siparişi Düzelt/Detay ile açıp geri dönünce
// liste kaldığı yerden açılır; başka bölümden gelince baştan (bkz.
// src/lib/ordersListState.ts).
interface OrdersListState {
  owner: string; // aynı sekmede başka kullanıcı girerse kayıt yok sayılır
  page: number; limit: number; statusFilter: string; dateFilter: string; customFrom: string; customTo: string;
  search: string; fieldFilters: FieldFilters; sortKey: SortKey | null; sortDir: SortDir;
}
function readListState(owner: string): OrdersListState | null {
  try {
    const raw = sessionStorage.getItem(ORDERS_LIST_STATE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<OrdersListState>;
    if (v.owner !== owner) return null;
    const str = (x: unknown) => (typeof x === "string" ? x : "");
    const ff = (v.fieldFilters && typeof v.fieldFilters === "object" ? v.fieldFilters : {}) as Partial<FieldFilters>;
    const arr = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []);
    return {
      owner,
      page: Number.isInteger(v.page) && v.page! > 0 ? v.page! : 1,
      limit: Number.isInteger(v.limit) && v.limit! > 0 ? v.limit! : 20,
      statusFilter: str(v.statusFilter), dateFilter: str(v.dateFilter), customFrom: str(v.customFrom), customTo: str(v.customTo),
      search: str(v.search),
      fieldFilters: {
        customer_name: str(ff.customer_name), plate: str(ff.plate), service_name: arr(ff.service_name), supplier: arr(ff.supplier),
        stock_code: str(ff.stock_code), size_desc: str(ff.size_desc), brand: str(ff.brand), model_name: str(ff.model_name), payment_type: arr(ff.payment_type),
      },
      sortKey: typeof v.sortKey === "string" ? v.sortKey : null,
      sortDir: v.sortDir === "desc" ? "desc" : "asc",
    };
  } catch {
    return null;
  }
}

export default function OrdersPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const allowed = useViewGuard("orders");
  const canEdit = usePermission("orders.edit");
  const canDelete = usePermission("orders.delete");
  // İşlemler sütunu her zaman Detay içerir, Düzenle/Sil izne göre eklenir —
  // sütun genişliği görünen buton sayısına göre daralır, aksi halde izni
  // olmayan kullanıcılarda (ör. sadece orders.view) sütun boş yer kaplardı
  // (özellikle mobilde fark ediliyordu).
  // Detay ve Kopyala izinsiz her zaman gösterilir (Kopyala salt navigasyon —
  // gerçek oluşturma izni POST /api/orders'ta ayrıca kontrol edilir, bkz. o
  // route'un izin gerektirmeme notu); Düzenle/Sil izne göre eklenir.
  const orderActionCount = 2 + (canEdit ? 1 : 0) + (canDelete ? 1 : 0);
  const ORDER_ACTIONS_WIDTH: Record<number, { cell: string; statusOffset: string }> = {
    1: { cell: "w-[44px] min-w-[44px] max-w-[44px] sm:w-[90px] sm:min-w-[90px] sm:max-w-[90px]", statusOffset: "sm:right-[90px]" },
    2: { cell: "w-[70px] min-w-[70px] max-w-[70px] sm:w-[155px] sm:min-w-[155px] sm:max-w-[155px]", statusOffset: "sm:right-[155px]" },
    3: { cell: "w-[96px] min-w-[96px] max-w-[96px] sm:w-[220px] sm:min-w-[220px] sm:max-w-[220px]", statusOffset: "sm:right-[220px]" },
    4: { cell: "w-[122px] min-w-[122px] max-w-[122px] sm:w-[285px] sm:min-w-[285px] sm:max-w-[285px]", statusOffset: "sm:right-[285px]" },
  };
  // Yeni görünümde işlemler masaüstünde de yalnızca ikon (34px kare):
  // genişlik = n×34px buton + (n−1)×2px boşluk + 24px hücre iç dolgusu.
  const ORDER_ACTIONS_WIDTH_V2: Record<number, { cell: string; statusOffset: string }> = {
    1: { cell: "w-[44px] min-w-[44px] max-w-[44px] sm:w-[58px] sm:min-w-[58px] sm:max-w-[58px]", statusOffset: "sm:right-[58px]" },
    2: { cell: "w-[70px] min-w-[70px] max-w-[70px] sm:w-[94px] sm:min-w-[94px] sm:max-w-[94px]", statusOffset: "sm:right-[94px]" },
    3: { cell: "w-[96px] min-w-[96px] max-w-[96px] sm:w-[130px] sm:min-w-[130px] sm:max-w-[130px]", statusOffset: "sm:right-[130px]" },
    4: { cell: "w-[122px] min-w-[122px] max-w-[122px] sm:w-[166px] sm:min-w-[166px] sm:max-w-[166px]", statusOffset: "sm:right-[166px]" },
  };
  const [rows, setRows] = useState<OrderRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalAmount, setTotalAmount] = useState(0);
  const [totalKar, setTotalKar] = useState(0);
  // Yeni görünümün özet kartları için (bkz. /api/orders GET order_count/pending_count).
  const [orderCount, setOrderCount] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  // Ortalama günlük tutar/kâr için — bkz. /api/orders GET. workingDaySpan,
  // Randevu Ayarları'ndaki GERÇEK çalışma günlerine göre hesaplanır (ör.
  // Pazar kapalıysa sayılmaz); workingHoursConfigured false ise bu ayar hiç
  // doldurulmamış demektir, ortalama YANLIŞ bir varsayımla gösterilmez.
  const [workingHoursConfigured, setWorkingHoursConfigured] = useState(true);
  const [workingDaySpan, setWorkingDaySpan] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  // "" hem "henüz seçim yapılmadı" hem de kullanıcının bilinçli seçtiği "Tümü"
  // anlamına gelebildiğinden, ayarlardaki varsayılan filtrenin kullanıcının
  // (Tümü dahil) kendi seçimini ezmemesi için ayrı bir "dokunuldu mu" bayrağı
  // gerekir — updateDateFilter üzerinden değiştirilen her yerde true olur.
  const dateFilterTouchedRef = useRef(false);
  function updateDateFilter(v: string) {
    dateFilterTouchedRef.current = true;
    setDateFilter(v);
  }
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [search, setSearch] = useState("");
  // Her tuş vuruşunda sunucuya sorgu atılmasını önlemek için — input anında
  // (search) güncellenir, fetch/Dışa Aktar sorgusu 350ms sonra debounce'lu
  // değere (debouncedSearch) bakar.
  const debouncedSearch = useDebouncedValue(search, 350);
  const [fieldFilters, setFieldFilters] = useState<FieldFilters>(EMPTY_FIELD_FILTERS);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const filterDialog = useDialog(() => setShowFilterModal(false));
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  const [importHasWarning, setImportHasWarning] = useState(false);
  const [importStage, setImportStage] = useState<"reading" | "uploading" | "">("");
  const [importProgress, setImportProgress] = useState({ current: 0, total: 0 });
  const {
    visibleCols, toggleVisible, showColPicker, setShowColPicker,
    menuColumns, visibleOrderedColumns,
    dragColKey, setDragColKey, handleColDragOver, commitColDrag, cancelColDrag, reorderable,
  } = useColumnPrefs(COLUMNS, { visibleColsKey: "orders_visible_cols", colOrderKey: "orders_col_order_v1" });
  const [showMobileActions, setShowMobileActions] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  // Filtrele modalındaki seçenekler TanStack önbelleğinden (bkz. src/lib/queries.ts).
  // Yalnızca modal açıkken çekilir: sayfa her açıldığında 3 ek istek (ödeme
  // şekilleri ayrıca tüm cari defteri hesaplıyor) Vercel CPU'sunda belirgindi.
  const queryClient = useQueryClient();
  const { data: servicesData, isLoading: servicesLoading } = useServices(showFilterModal);
  const { data: suppliersData, isLoading: suppliersLoading } = useSuppliers(showFilterModal);
  const { data: paymentTypesData, isLoading: paymentTypesLoading } = useOrderPaymentTypes(showFilterModal);
  const serviceOptions = useMemo(() => (servicesData ?? []).map((s) => s.name).sort((a, b) => a.localeCompare(b, "tr-TR")), [servicesData]);
  const supplierOptions = useMemo(() => (suppliersData ?? []).map((s) => s.name).sort((a, b) => a.localeCompare(b, "tr-TR")), [suppliersData]);
  const paymentTypeOptions = useMemo(() => [...(paymentTypesData ?? [])].sort((a, b) => a.localeCompare(b, "tr-TR")), [paymentTypesData]);
  // Genel Ayarlar'daki ödeme şekilleri listesi — Filtrele modalındaki
  // paymentTypeOptions'tan farklı (o gerçekten kullanılmış değerlerdir),
  // bu Excel içe aktarma normalizasyonu için kullanılır (bkz. handleImport).
  // AuthContext store'undan (bkz. /api/auth/me) — ayrı /api/settings isteği yok.
  const { user: authUser, loading: authLoading } = useAuth();
  const { isV2: v2 } = useAuth();
  const orderActionsWidth = (v2 ? ORDER_ACTIONS_WIDTH_V2 : ORDER_ACTIONS_WIDTH)[orderActionCount];
  const cellCtx: OrderCellContext = { lineDisplay: authUser?.orderLineDisplay ?? DEFAULT_ORDER_LINE_DISPLAY };
  const settingsPaymentTypes = authUser?.paymentTypes.length ? authUser.paymentTypes : DEFAULT_PAYMENT_TYPES;
  // Genel Ayarlar'daki varsayılan tarih filtresi store'a gelene kadar ilk
  // fetchOrders çağrısını erteler — yoksa sayfa açılışında önce "Tümü" ile
  // bir istek atılıp hemen ardından doğru filtreyle ikinci bir istek atılırdı.
  const [filtersReady, setFiltersReady] = useState(false);
  // Toplu Ödeme Şekli değiştirme (bkz. bulk-payment-type API) — satır bazlı
  // (order_services.id/line_id) seçim, çünkü liste tek sipariş için birden
  // fazla satır (line) döndürebilir ve Ödeme Şekli aslında satır seviyesinde
  // tutulur (bkz. r.payment_type = COALESCE(os.payment_type, o.payment_type)).
  const [selectedLineIds, setSelectedLineIds] = useState<Set<number>>(new Set());
  const [bulkPaymentType, setBulkPaymentType] = useState("");
  const [bulkApplying, setBulkApplying] = useState(false);

  // Filtrele modalındaki Yapılan İşlem/Tedarikçi/Ödeme Şekli çoklu seçim
  // listeleri — Yapılan İşlem/Tedarikçi katalogdan (Hizmetler/Tedarikçiler),
  // Ödeme Şekli ise gerçekten kullanılmış değerlerden ("Mail Order" tipleri
  // "<Tedarikçi> Mail Order" olarak dinamik oluştuğundan sabit liste yetmez)
  // doldurulur.

  // Store yüklenince (çoğu zaman sayfa açılmadan çoktan yüklüdür — layout'ta
  // bir kez çekilir) varsayılan tarih filtresi BİR KEZ uygulanıp liste açılır.
  // Kullanıcı Filtrele modalından kendi tarih filtresini (Tümü dahil) zaten
  // seçmişse dateFilterTouchedRef true olur — varsayılan onu ezmez. /me
  // başarısız olsa da loading false olur, liste yine açılır.
  // Kayıtlı liste durumu varsa (bkz. ORDERS_LIST_STATE_KEY) varsayılan yerine o
  // uygulanır; sayfa numarası filtre efektinde (restoredPageRef) kullanılır.
  const restoredPageRef = useRef<number | null>(null);
  const listOwner = authUser ? `${authUser.businessName}|${authUser.username}` : "";
  useEffect(() => {
    if (authLoading || filtersReady) return;
    const saved = readListState(listOwner);
    if (saved) {
      dateFilterTouchedRef.current = true;
      setStatusFilter(saved.statusFilter);
      setDateFilter(saved.dateFilter);
      setCustomFrom(saved.customFrom);
      setCustomTo(saved.customTo);
      setSearch(saved.search);
      setFieldFilters(saved.fieldFilters);
      setSortKey(saved.sortKey);
      setSortDir(saved.sortDir);
      setLimit(saved.limit);
      restoredPageRef.current = saved.page;
    } else if (authUser && !dateFilterTouchedRef.current) {
      setDateFilter(authUser.ordersDefaultDateFilter);
    }
    setFiltersReady(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, authUser, filtersReady]);

  useEffect(() => {
    if (!filtersReady) return;
    const state: OrdersListState = { owner: listOwner, page, limit, statusFilter, dateFilter, customFrom, customTo, search: debouncedSearch, fieldFilters, sortKey, sortDir };
    try { sessionStorage.setItem(ORDERS_LIST_STATE_KEY, JSON.stringify(state)); } catch { /* depolama kapalı */ }
  }, [filtersReady, listOwner, page, limit, statusFilter, dateFilter, customFrom, customTo, debouncedSearch, fieldFilters, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const ALIGN_CLASS = { left: "text-left", right: "text-right", center: "text-center" } as const;

  function SortTh({ sortK, label, align = "left", stickyClassName, narrow }: { sortK: SortKey; label: string; align?: "left" | "right" | "center"; stickyClassName?: string; narrow?: boolean }) {
    const active = sortKey === sortK;
    return (
      <th
        onClick={() => toggleSort(sortK)}
        className={`${narrow ? "px-2" : "px-4"} py-3 whitespace-nowrap cursor-pointer select-none ${v2 ? "text-[11px] font-semibold uppercase tracking-wider text-v2-fg-muted hover:text-v2-fg" : "font-medium text-gray-600 hover:text-gray-900"} ${ALIGN_CLASS[align]} ${stickyClassName ?? ""}`}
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

  async function deleteOrder(id: number) {
    if (!(await confirm({ message: `#${id} numaralı siparişi silmek istediğinize emin misiniz?`, confirmText: "Sil", variant: "danger" }))) return;
    setDeletingId(id);
    try {
      await fetch(`/api/orders/${id}`, { method: "DELETE" });
      // Silinen siparişin stoğu geri döner, ödeme şekli seçenekleri değişebilir.
      invalidateAfter(queryClient, "orderDelete");
      await fetchOrders(page);
    } finally {
      setDeletingId(null);
    }
  }

  // Aktif filtreleri query param'a çevirir — hem liste fetch'i hem Excel'e
  // Dışa Aktar butonu aynı fonksiyonu kullanır ki ikisi asla farklı sonuç
  // vermesin (bkz. handleExport).
  function buildFilterParams(): URLSearchParams {
    const params = new URLSearchParams();
    if (statusFilter) params.set("status", statusFilter);

    if (dateFilter === "ozel") {
      if (customFrom) params.set("dateFrom", customFrom);
      if (customTo) params.set("dateTo", customTo);
    } else if (dateFilter) {
      const { dateFrom, dateTo } = getDateRange(dateFilter);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
    }
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (fieldFilters.customer_name) params.set("customer_name", fieldFilters.customer_name);
    if (fieldFilters.plate) params.set("plate", fieldFilters.plate);
    fieldFilters.service_name.forEach((v) => params.append("service_name", v));
    fieldFilters.supplier.forEach((v) => params.append("supplier", v));
    if (fieldFilters.stock_code) params.set("stock_code", fieldFilters.stock_code);
    if (fieldFilters.size_desc) params.set("size_desc", fieldFilters.size_desc);
    if (fieldFilters.brand) params.set("brand", fieldFilters.brand);
    if (fieldFilters.model_name) params.set("model_name", fieldFilters.model_name);
    fieldFilters.payment_type.forEach((v) => params.append("payment_type", v));
    if (sortKey) { params.set("sortBy", sortKey); params.set("sortDir", sortDir); }
    return params;
  }

  async function fetchOrders(targetPage = page) {
    setLoading(true);
    const params = buildFilterParams();
    params.set("page", String(targetPage));
    params.set("limit", String(limit));

    const res = await fetch(`/api/orders?${params}`);
    const data = await res.json();
    // Kayıtlı sayfa artık yoksa (arada siparişler silinmiş) son sayfaya geç.
    const lastPage = Math.max(1, Math.ceil((data.total ?? 0) / limit));
    if (targetPage > lastPage && (data.total ?? 0) > 0) {
      setPage(lastPage);
      return;
    }
    setRows(Array.isArray(data.items) ? data.items : []);
    setTotal(data.total ?? 0);
    setTotalAmount(data.totalAmount ?? 0);
    setTotalKar(data.totalKar ?? 0);
    setOrderCount(data.orderCount ?? 0);
    setPendingCount(data.pendingCount ?? 0);
    setWorkingHoursConfigured(data.workingHoursConfigured ?? true);
    setWorkingDaySpan(data.workingDaySpan ?? 0);
    setLoading(false);
    // Gösterilen satırlar değiştiğinden (filtre/sayfa değişikliği veya toplu
    // işlem sonrası yenileme) önceki seçim artık geçerli satırlara karşılık
    // gelmeyebilir.
    setSelectedLineIds(new Set());
  }

  function toggleLineSelected(lineId: number) {
    setSelectedLineIds((prev) => {
      const next = new Set(prev);
      if (next.has(lineId)) next.delete(lineId); else next.add(lineId);
      return next;
    });
  }

  // visibleSelectableIds (null line_id'li anomalik satırlar hariç tüm görünen
  // satırlar) component gövdesinin altında hesaplanır — bu fonksiyon yalnızca
  // tıklamayla (render tamamlandıktan sonra) çağrıldığından güncel değeri kapar.
  function toggleSelectAllVisible() {
    setSelectedLineIds((prev) => {
      if (allVisibleSelected) {
        const next = new Set(prev);
        visibleSelectableIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...Array.from(prev), ...visibleSelectableIds]);
    });
  }

  async function applyBulkPaymentType() {
    if (!bulkPaymentType || selectedLineIds.size === 0) return;
    const count = selectedLineIds.size;
    if (!(await confirm(`${count} satırın ödeme şeklini "${bulkPaymentType}" olarak değiştirmek istediğinize emin misiniz?`))) return;
    setBulkApplying(true);
    try {
      const res = await fetch("/api/orders/bulk-payment-type", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ line_ids: Array.from(selectedLineIds), payment_type: bulkPaymentType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Güncellenemedi.");
      if (data.skipped > 0) {
        toast.success(
          `${data.updated} satırın ödeme şekli güncellendi. ${data.skipped} satır atlandı (ödemesi birden fazla tipe bölünmüş ya da cari borcuna tahsilat düşmüş sipariş) — bu siparişleri Düzelt ekranından değiştirebilirsiniz.`
        );
      } else {
        toast.success(`${data.updated} satırın ödeme şekli güncellendi.`);
      }
      setBulkPaymentType("");
      invalidateAfter(queryClient, "orderPaymentType");
      await fetchOrders(page);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setBulkApplying(false);
    }
  }

  const prevPageRef = useRef(page);
  useEffect(() => {
    if (!filtersReady) return;
    // Geri dönüşte arama kutusu geri yüklendiyse gecikmeli (debounce) değer
    // ona yetişene kadar beklenir — yoksa önce aramasız 1. sayfa çekilirdi.
    if (restoredPageRef.current != null && debouncedSearch !== search) return;
    // Filtre değişince 1. sayfaya dönülür; geri dönüşte kayıtlı sayfaya.
    const target = restoredPageRef.current ?? 1;
    restoredPageRef.current = null;
    // page 3'teyken filtre değişirse aşağıdaki sayfa efekti de 3→1 değişimini
    // görüp aynı 1. sayfayı ikinci kez çekerdi — burada çekildiği işaretlenir.
    prevPageRef.current = target;
    setPage(target);
    fetchOrders(target);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersReady, statusFilter, dateFilter, customFrom, customTo, debouncedSearch, fieldFilters, sortKey, sortDir, limit]);

  // Sayfa değişince (pagination) fetch eder — ama filtre efekti de her
  // tetiklendiğinde page'i 1'e resetliyor ve kendi fetchOrders(1)'ini
  // çağırıyor; page burada gerçekten değişmediyse (ör. ayarlar yüklenip
  // filtersReady true olduğunda) tekrar aynı isteği atmamak için önceki
  // page değeriyle karşılaştırılıyor.
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    fetchOrders(page);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setImportMsg("");
    setImportHasWarning(false);
    setImportStage("reading");
    setImportProgress({ current: 0, total: 0 });
    try {
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(new Uint8Array(buffer), { type: "array" });
      const sheetName = workbook.SheetNames.find((n) => n.toLocaleLowerCase("tr-TR").includes("satış")) ?? workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });

      let parsed: { orders: ParsedOrder[]; skipped: number };
      try {
        parsed = parseOrderRows(rawRows, settingsPaymentTypes);
      } catch (err) {
        setImportMsg(err instanceof Error ? err.message : "Dosya okunamadı.");
        setImportHasWarning(true);
        return;
      }

      if (parsed.orders.length === 0) {
        setImportMsg("Aktarılacak sipariş bulunamadı.");
        setImportHasWarning(true);
        return;
      }

      setImportStage("uploading");
      const batches = chunk(parsed.orders, IMPORT_BATCH_SIZE);
      setImportProgress({ current: 0, total: parsed.orders.length });

      let imported = 0;
      let duplicates = 0;
      let changedDuplicates = 0;
      let productsAdded = 0;
      let duplicateOrderNo = 0;
      for (const batch of batches) {
        const res = await fetch("/api/orders/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orders: batch }),
        });
        const data = await res.json();
        if (!res.ok) {
          setImportMsg(
            `${imported} sipariş aktarıldıktan sonra hata oluştu: ${data.error ?? "Bilinmeyen hata."}`
          );
          setImportHasWarning(true);
          setPage(1);
          await fetchOrders(1);
          return;
        }
        imported += data.imported ?? 0;
        duplicates += data.duplicates ?? 0;
        changedDuplicates += data.changedDuplicates ?? 0;
        productsAdded += data.productsAdded ?? 0;
        duplicateOrderNo += data.duplicateOrderNo ?? 0;
        setImportProgress((prev) => ({ ...prev, current: Math.min(prev.total, prev.current + batch.length) }));
      }

      setImportMsg(
        `${imported} sipariş içe aktarıldı.` +
        (duplicates ? ` ${duplicates} sipariş daha önce aktarıldığı için atlandı.` : "") +
        (changedDuplicates
          ? ` DİKKAT: bunlardan ${changedDuplicates} tanesinde şu anki dosyadaki satır sayısı kayıtlı siparişten farklı — dosyaya sonradan satır eklenmiş olabilir, bu satırlar aktarılmadı, elle kontrol edin.`
          : "") +
        (duplicateOrderNo
          ? ` DİKKAT: ${duplicateOrderNo} sipariş, Sipariş No sütunundaki numara başka bir siparişte zaten kullanıldığı için aktarılamadı.`
          : "") +
        (parsed.skipped ? ` ${parsed.skipped} satır tarih/işlem bilgisi olmadığı için atlandı.` : "") +
        (productsAdded ? ` Ürün kataloğuna eksik olan ${productsAdded} ürün kodu eklendi.` : "")
      );
      setImportHasWarning(changedDuplicates > 0 || duplicateOrderNo > 0);
      // İçe aktarma yeni müşteri/tedarikçi/hizmet ve ürün kodu da ekler.
      invalidateAfter(queryClient, "order");
      setPage(1);
      await fetchOrders(1);
    } catch {
      setImportMsg("Dosya işlenirken hata oluştu.");
      setImportHasWarning(true);
    } finally {
      setImporting(false);
      setImportStage("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function handleExport() {
    const params = buildFilterParams();
    window.location.href = `/api/orders/export?${params}`;
  }

  const activeFilterCount =
    (statusFilter ? 1 : 0) + (dateFilter ? 1 : 0) +
    Object.values(fieldFilters).filter((v) => Array.isArray(v) ? v.length > 0 : v.trim()).length;

  // Ortalama Günlük Tutar/Kâr — Ustalas'ın isteği: toplamın yanında, aktif
  // filtrelerle eşleşen siparişlerin GERÇEK çalışma gününe (Randevu
  // Ayarları'ndaki Çalışma Saatleri — ör. Pazar kapalıysa sayılmaz)
  // bölünmüş hâli de görünsün. workingDaySpan/workingHoursConfigured
  // sunucudan gelir (bkz. /api/orders GET, src/lib/appointmentSlots.ts
  // countWorkingDays).
  const avgDailyAmount = workingDaySpan > 0 ? totalAmount / workingDaySpan : 0;
  const avgDailyKar = workingDaySpan > 0 ? totalKar / workingDaySpan : 0;

  // + 2: her zaman görünen Statü ve İşlemler sütunları.
  const visibleColCount = COLUMNS.filter((c) => visibleCols[c.key]).length + 2 + (canEdit ? 1 : 0);

  // Parçalı ödemesi olan (order_payments'ta birden fazla farklı tipi kayıtlı)
  // siparişlerin satırları toplu ödeme şekli değiştirmeye dahil edilemez (bkz.
  // bulk-payment-type route'undaki mixed_orders filtresi). Ayrıca hiç "Ödeme Al
  // & Kapat" ile kapatılmamış (order_payments'ta hiç satırı olmayan, hâlâ
  // BEKLEMEDE) siparişler de hariç tutulur — bu araç sadece zaten kapatılmış bir
  // siparişin ödeme ETİKETİNİ düzeltmek içindir; aksi halde sipariş "Fatura
  // Edildi." gibi görünüp status BEKLEMEDE kalabilir (bkz. #933 vakası). Her iki
  // koşul da bulk-payment-type route'undaki EXISTS/NOT IN filtreleriyle birebir
  // aynı olmalı — seçilemeyeceklerini kullanıcı işaretlemeyi denemeden önce görsün.
  const visibleSelectableIds = rows
    .filter((r) => r.line_id != null && !r.has_split_payment && r.has_payment_record && !cariPaidIn(r))
    .map((r) => r.line_id as number);
  const allVisibleSelected = visibleSelectableIds.length > 0 && visibleSelectableIds.every((id) => selectedLineIds.has(id));

  if (!allowed) return null;

  return (
    <div onClick={() => { setShowColPicker(false); setShowMobileActions(false); }}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-6">
        {v2 ? (
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-v2-fg">Siparişler</h1>
          </div>
        ) : (
          <h1 className="text-2xl font-bold text-gray-800">Sipariş Listesi</h1>
        )}
        <div className="flex gap-1.5 sm:gap-2">
          <input
            type="file"
            accept=".xlsx,.xls"
            ref={fileInputRef}
            onChange={handleImport}
            className="hidden"
          />

          {/* Masaüstü: ayrı ayrı butonlar */}
          <div className="hidden sm:flex gap-2">
            {canEdit && (
              <button
                onClick={() => { window.location.href = "/api/orders/import/template"; }}
                className="shrink-0 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-500 hover:bg-gray-50 flex items-center gap-1 whitespace-nowrap"
              >
                Şablon İndir
                <Tooltip text="Tarih, Plaka ve Yapılan İşlem zorunludur, diğer sütunlar isteğe bağlıdır.">
                  <span className="text-gray-400 hover:text-gray-600 cursor-help">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9 5.25h.008v.008H12v-.008z" />
                    </svg>
                  </span>
                </Tooltip>
              </button>
            )}
            {canEdit && (
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={importing}
                className="shrink-0 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 whitespace-nowrap"
              >
                {importing ? "İçe Aktarılıyor..." : "Excel'den İçe Aktar"}
              </button>
            )}
            <button
              onClick={handleExport}
              className="shrink-0 px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
            >
              {activeFilterCount > 0 || search ? "Filtreliyi Dışa Aktar" : "Dışa Aktar"}
            </button>
            <Link
              href="/"
              className="shrink-0 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium whitespace-nowrap v2:hidden"
            >
              + Sipariş Ekle
            </Link>
          </div>

          {/* Mobil: hızlı menü altında toplanmış aksiyonlar */}
          <div className="relative sm:hidden shrink-0">
            <button
              onClick={(e) => { e.stopPropagation(); setShowMobileActions((v) => !v); }}
              className="shrink-0 px-3 py-1.5 border border-gray-300 rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50 flex items-center gap-1 whitespace-nowrap"
            >
              İşlemler
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {showMobileActions && (
              <div
                className="absolute left-0 top-full mt-1 z-30 bg-white border border-gray-200 rounded-xl shadow-lg py-1 w-56"
                onClick={(e) => e.stopPropagation()}
              >
                {canEdit && (
                  <button
                    onClick={() => { setShowMobileActions(false); window.location.href = "/api/orders/import/template"; }}
                    className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    Şablon İndir
                  </button>
                )}
                {canEdit && (
                  <button
                    onClick={() => { setShowMobileActions(false); fileInputRef.current?.click(); }}
                    disabled={importing}
                    className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    {importing ? "İçe Aktarılıyor..." : "Excel'den İçe Aktar"}
                  </button>
                )}
                <button
                  onClick={() => { setShowMobileActions(false); handleExport(); }}
                  className="w-full text-left px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
                >
                  {activeFilterCount > 0 || search ? "Filtreliyi Dışa Aktar" : "Dışa Aktar"}
                </button>
                <Link
                  href="/"
                  onClick={() => setShowMobileActions(false)}
                  className="block px-4 py-2.5 text-sm font-medium text-blue-600 hover:bg-blue-50 v2:hidden"
                >
                  + Sipariş Ekle
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {importMsg && (
        <div className={`mb-4 p-3 rounded-lg text-sm border ${importHasWarning
          ? "bg-orange-50 border-orange-200 text-orange-700"
          : "bg-green-50 border-green-200 text-green-700"
          }`}>
          {importMsg}
        </div>
      )}

      {v2 && (
        <OrdersKpiCards
          loading={loading}
          totalAmount={totalAmount}
          totalKar={totalKar}
          orderCount={orderCount}
          pendingCount={pendingCount}
          dateFilter={dateFilter}
          workingDaySpan={workingDaySpan}
          workingHoursConfigured={workingHoursConfigured}
          avgDailyAmount={avgDailyAmount}
          avgDailyKar={avgDailyKar}
          pendingActive={statusFilter === "BEKLEMEDE"}
          onTogglePending={() => setStatusFilter((v) => (v === "BEKLEMEDE" ? "" : "BEKLEMEDE"))}
        />
      )}

      {/* Filtreler */}
      <div className="bg-white rounded-xl shadow-sm p-4 mb-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={(e) => { e.stopPropagation(); setShowFilterModal(true); }}
            className="shrink-0 px-3 py-2 border border-gray-300 rounded-lg text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-2"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h18M6 8h12M9 12h6M11 16h2" />
            </svg>
            Filtrele
            {activeFilterCount > 0 && (
              <span className="bg-blue-600 text-white text-xs font-bold rounded-full min-w-[1.25rem] h-5 px-1 flex items-center justify-center">
                {activeFilterCount}
              </span>
            )}
          </button>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Hızlı ara: Plaka, Müşteri, Tedarikçi..."
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 flex-1 min-w-0 sm:w-96 sm:flex-none"
          />

          {activeFilterCount > 0 && (
            <button
              onClick={() => { setStatusFilter(""); updateDateFilter(""); setCustomFrom(""); setCustomTo(""); setFieldFilters(EMPTY_FIELD_FILTERS); }}
              className="hidden sm:inline text-sm text-gray-400 hover:text-gray-700"
            >
              Filtreleri Temizle
            </button>
          )}
        </div>



        <div className="flex flex-wrap items-stretch gap-1.5 sm:gap-3 sm:ml-auto">
          {/* Yeni görünüm: tek tıkla tarih aralığı (Filtrele modalındaki
              Tarih seçimiyle aynı state). Özet kutusu yerine üstteki kartlar. */}
          {v2 && (
            <div role="group" aria-label="Tarih aralığı" className="flex gap-0.5 rounded-lg bg-v2-muted p-[3px]">
              {DATE_PRESETS.map((p) => {
                const active = dateFilter === p.value;
                return (
                  <button
                    key={p.value || "all"}
                    type="button"
                    aria-pressed={active}
                    onClick={() => { updateDateFilter(p.value); setCustomFrom(""); setCustomTo(""); }}
                    className={`h-8 rounded-md px-3 text-[13px] whitespace-nowrap transition-colors ${
                      active ? "bg-v2-surface font-semibold text-v2-fg shadow-sm" : "font-medium text-v2-fg-muted hover:text-v2-fg"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          )}
          <div className={`${v2 ? "hidden" : "flex"} flex-wrap items-center gap-2 sm:gap-4 px-2 sm:px-4 py-1 sm:py-1.5 bg-gray-50 border border-gray-200 rounded-lg sm:shrink-0`}>
            <div>
              <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Toplam Tutar</div>
              {loading ? (
                <div className="h-4 w-16 bg-gray-200 rounded animate-pulse mt-0.5" />
              ) : (
                <div className="text-xs sm:text-sm font-semibold text-gray-800 whitespace-nowrap">{formatCurrency(totalAmount)}</div>
              )}
            </div>
            <div className="w-px h-6 sm:h-7 bg-gray-200" />
            <div>
              <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Kâr</div>
              {loading ? (
                <div className="h-4 w-16 bg-gray-200 rounded animate-pulse mt-0.5" />
              ) : (
                <div className={`text-xs sm:text-sm font-semibold whitespace-nowrap ${totalKar >= 0 ? "text-green-600" : "text-red-500"}`}>
                  {formatCurrency(totalKar)}
                </div>
              )}
            </div>
            {loading ? (
              <>
                <div className="w-px h-6 sm:h-7 bg-gray-200" />
                <div>
                  <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Ort. Günlük Tutar</div>
                  <div className="h-4 w-16 bg-gray-200 rounded animate-pulse mt-0.5" />
                </div>
                <div className="w-px h-6 sm:h-7 bg-gray-200" />
                <div>
                  <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Ort. Günlük Kâr</div>
                  <div className="h-4 w-16 bg-gray-200 rounded animate-pulse mt-0.5" />
                </div>
              </>
            ) : workingDaySpan > 0 ? (
              <>
                <div className="w-px h-6 sm:h-7 bg-gray-200" />
                <div>
                  <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Ort. Günlük Tutar ({workingDaySpan} gün)</div>
                  <div className="text-xs sm:text-sm font-semibold text-gray-800 whitespace-nowrap">{formatCurrency(avgDailyAmount)}</div>
                </div>
                <div className="w-px h-6 sm:h-7 bg-gray-200" />
                <div>
                  <div className="text-[9px] sm:text-[10px] font-medium text-gray-500 uppercase tracking-wide">Ort. Günlük Kâr ({workingDaySpan} gün)</div>
                  <div className={`text-xs sm:text-sm font-semibold whitespace-nowrap ${avgDailyKar >= 0 ? "text-green-600" : "text-red-500"}`}>
                    {formatCurrency(avgDailyKar)}
                  </div>
                </div>
              </>
            ) : !workingHoursConfigured ? (
              <>
                <div className="w-px h-6 sm:h-7 bg-gray-200" />
                <div className="flex items-center">
                  <Link
                    href="/admin/appointments/ayarlar"
                    className="text-[10px] sm:text-xs text-blue-600 hover:text-blue-800 underline"
                    title="Ort. Günlük Tutar/Kâr gösterebilmek için Çalışma Saatlerinizi girin"
                  >
                    Ort. Günlük için Çalışma Saatlerini girin
                  </Link>
                </div>
              </>
            ) : null}
          </div>
          <div className="relative shrink-0 flex">
            <button
              onClick={(e) => { e.stopPropagation(); setShowColPicker((v) => !v); }}
              className="h-full py-2 sm:py-0 px-1.5 sm:px-3 border border-gray-300 rounded-lg text-[11px] sm:text-sm text-gray-600 hover:bg-gray-50 flex items-center gap-1 sm:gap-2 whitespace-nowrap"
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
                positionClassName="right-0 w-52"
              />
            )}
          </div>
        </div>
      </div>

      {/* Filtreleme Modalı */}
      {showFilterModal && (
        <div
          ref={filterDialog}
          role="dialog"
          aria-modal="true"
          aria-label="Siparişleri Filtrele"
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setShowFilterModal(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] overflow-y-auto flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-6 pb-4">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold text-gray-800">Siparişleri Filtrele</h2>
              <button aria-label="Kapat" onClick={() => setShowFilterModal(false)} className="-m-2 rounded-lg p-2 text-gray-400 hover:text-gray-600">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Tarih</label>
                <select
                  value={dateFilter}
                  onChange={(e) => updateDateFilter(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Tümü</option>
                  <option value="bugun">Bugün</option>
                  <option value="bu_hafta">Bu Hafta</option>
                  <option value="bu_ay">Bu Ay</option>
                  <option value="ozel">Özel Aralık</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Statü</label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Tümü</option>
                  <option value="BEKLEMEDE">Beklemede</option>
                  <option value="TAMAMLANDI">Tamamlandı</option>
                </select>
              </div>

              {dateFilter === "ozel" && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Başlangıç</label>
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Bitiş</label>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Müşteri</label>
                <input
                  type="text"
                  value={fieldFilters.customer_name}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, customer_name: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Plaka</label>
                <input
                  type="text"
                  value={fieldFilters.plate}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, plate: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Yapılan İşlem</label>
                <MultiSelectDropdown
                  options={serviceOptions}
                  loading={servicesLoading}
                  selected={fieldFilters.service_name}
                  onChange={(vals) => setFieldFilters((f) => ({ ...f, service_name: vals }))}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Tedarikçi</label>
                <MultiSelectDropdown
                  options={supplierOptions}
                  loading={suppliersLoading}
                  selected={fieldFilters.supplier}
                  onChange={(vals) => setFieldFilters((f) => ({ ...f, supplier: vals }))}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Stok Kodu</label>
                <input
                  type="text"
                  value={fieldFilters.stock_code}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, stock_code: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Ebat</label>
                <input
                  type="text"
                  value={fieldFilters.size_desc}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, size_desc: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Marka</label>
                <input
                  type="text"
                  value={fieldFilters.brand}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, brand: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Model</label>
                <input
                  type="text"
                  value={fieldFilters.model_name}
                  onChange={(e) => setFieldFilters((f) => ({ ...f, model_name: e.target.value }))}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Ödeme Şekli</label>
                <MultiSelectDropdown
                  options={paymentTypeOptions}
                  loading={paymentTypesLoading}
                  selected={fieldFilters.payment_type}
                  onChange={(vals) => setFieldFilters((f) => ({ ...f, payment_type: vals }))}
                />
              </div>
            </div>
            </div>

            <div className="sticky bottom-0 sm:static bg-white border-t border-gray-100 sm:border-t-0 px-6 py-4 sm:pt-0 sm:pb-6 flex gap-3">
              <button
                onClick={() => { setStatusFilter(""); updateDateFilter(""); setCustomFrom(""); setCustomTo(""); setFieldFilters(EMPTY_FIELD_FILTERS); }}
                className="flex-1 border border-gray-300 text-gray-700 text-sm sm:text-base font-medium py-2 sm:py-2.5 rounded-lg hover:bg-gray-50"
              >
                Filtreleri Temizle
              </button>
              <button
                onClick={() => setShowFilterModal(false)}
                className="flex-1 bg-blue-600 hover:bg-blue-700 text-white text-sm sm:text-base font-semibold py-2 sm:py-2.5 rounded-lg transition-colors"
              >
                Uygula
              </button>
            </div>
          </div>
        </div>
      )}

      {canEdit && selectedLineIds.size > 0 && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4 flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-blue-900">{selectedLineIds.size} satır seçili</span>
          <select
            value={bulkPaymentType}
            onChange={(e) => setBulkPaymentType(e.target.value)}
            className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">Ödeme şekli seçin...</option>
            {flatPaymentOptions(settingsPaymentTypes).map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <button
            onClick={applyBulkPaymentType}
            disabled={!bulkPaymentType || bulkApplying}
            className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white text-sm font-medium rounded-lg transition-colors"
          >
            {bulkApplying ? "Uygulanıyor..." : "Ödeme Şeklini Değiştir"}
          </button>
          <button
            onClick={() => setSelectedLineIds(new Set())}
            className="text-sm text-gray-500 hover:text-gray-700"
          >
            Seçimi Temizle
          </button>
        </div>
      )}

      {/* Tablo */}
      <div className="bg-white rounded-xl shadow-sm overflow-clip">
        <StickyScrollX>
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-gray-50 border-b border-gray-200">
              <tr>
                {canEdit && (
                  <th className="w-8 px-2 py-3">
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-blue-500 cursor-pointer"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label="Tümünü seç"
                    />
                  </th>
                )}
                {visibleOrderedColumns.map((c) => (
                  <SortTh key={c.key} sortK={c.key} label={c.label} align={c.align} narrow={c.narrow} />
                ))}
                <SortTh sortK="status" label="Statü" align="center" stickyClassName={`sm:sticky ${orderActionsWidth.statusOffset} sm:z-20 sm:bg-gray-50 ${v2 ? "sm:shadow-[-1px_0_0_0_rgb(var(--v2-line))]" : "sm:shadow-[-1px_0_0_0_#e5e7eb]"}`} />
                <th className={`px-1.5 py-3 sticky right-0 z-20 bg-gray-50 ${orderActionsWidth.cell}`}></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {loading ? (
                Array.from({ length: SKELETON_ROWS }).map((_, i) => (
                  <tr key={`skeleton-${i}`}>
                    {canEdit && (
                      <td className="px-2 py-3">
                        <div className="h-4 w-4 bg-gray-100 rounded animate-pulse" />
                      </td>
                    )}
                    {visibleOrderedColumns.map((c) => (
                      <td key={c.key} className="px-4 py-3">
                        <div className={`h-4 ${c.skeletonWidth} bg-gray-100 rounded animate-pulse`} />
                      </td>
                    ))}
                    <td className="px-4 py-3 text-center">
                      <div className="h-5 w-16 bg-gray-100 rounded-full animate-pulse mx-auto" />
                    </td>
                    <td className="px-4 py-3">
                      <div className="h-4 w-20 bg-gray-100 rounded animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColCount} className="p-12 text-center text-gray-400">
                    {activeFilterCount > 0 || search.trim() ? "Filtrelere uyan sipariş bulunamadı." : "Sipariş bulunamadı."}
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  return (
                    <tr key={`${r.id}-${r.line_id ?? "none"}`} className="group hover:bg-gray-50 transition-colors">
                      {canEdit && (
                        <td className="px-2 py-3">
                          {r.line_id != null && (
                            r.has_split_payment ? (
                              <Tooltip align="left" text="Ödemesi birden fazla farklı tipe bölünmüş sipariş toplu ödeme şekli değişikliğine dahil edilemez — Düzelt ekranından değiştirin.">
                                <input
                                  type="checkbox"
                                  disabled
                                  className="w-4 h-4 accent-gray-300 cursor-not-allowed"
                                  aria-label={`#${r.id} parçalı ödemeli, seçilemez`}
                                />
                              </Tooltip>
                            ) : cariPaidIn(r) ? (
                              <Tooltip align="left" text="Cari borcuna tahsilat düşmüş sipariş toplu ödeme şekli değişikliğine dahil edilemez — değişirse tahsilat başka bir siparişe kayar. Düzelt ekranından değiştirin.">
                                <input
                                  type="checkbox"
                                  disabled
                                  className="w-4 h-4 accent-gray-300 cursor-not-allowed"
                                  aria-label={`#${r.id} cari tahsilatı var, seçilemez`}
                                />
                              </Tooltip>
                            ) : !r.has_payment_record ? (
                              <Tooltip align="left" text="Henüz 'Ödeme Al & Kapat' ile kapatılmamış sipariş toplu ödeme şekli değişikliğine dahil edilemez — önce siparişi kapatın.">
                                <input
                                  type="checkbox"
                                  disabled
                                  className="w-4 h-4 accent-gray-300 cursor-not-allowed"
                                  aria-label={`#${r.id} henüz kapatılmamış, seçilemez`}
                                />
                              </Tooltip>
                            ) : (
                              <input
                                type="checkbox"
                                className="w-4 h-4 accent-blue-500 cursor-pointer"
                                checked={selectedLineIds.has(r.line_id)}
                                onChange={() => toggleLineSelected(r.line_id!)}
                                aria-label={`#${r.id} satırını seç`}
                              />
                            )
                          )}
                        </td>
                      )}
                      {visibleOrderedColumns.map((c) => (
                        <td key={c.key} className={typeof c.tdClassName === "function" ? c.tdClassName(r) : c.tdClassName} title={c.title?.(r)}>
                          {c.cell(r, cellCtx)}
                        </td>
                      ))}
                      <td className={`px-1.5 py-3 text-center sm:sticky ${orderActionsWidth.statusOffset} sm:z-10 sm:bg-white sm:group-hover:bg-gray-50 ${v2 ? "sm:shadow-[-1px_0_0_0_rgb(var(--v2-line))]" : "sm:shadow-[-1px_0_0_0_#f3f4f6]"}`}>
                        {v2 ? (
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap ${
                              r.status === "TAMAMLANDI" ? "bg-v2-success-bg text-v2-success-fg" : "bg-v2-warning-bg text-v2-warning-fg"
                            }`}
                          >
                            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
                            {r.status === "TAMAMLANDI" ? "Tamamlandı" : "Beklemede"}
                          </span>
                        ) : (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${
                              r.status === "TAMAMLANDI"
                                ? "bg-green-100 text-green-700"
                                : "bg-yellow-100 text-yellow-700"
                            }`}
                          >
                            {r.status === "TAMAMLANDI" ? "Tamamlandı" : "Beklemede"}
                          </span>
                        )}
                      </td>
                      <td className={`px-1 sm:px-3 py-3 sticky right-0 z-10 bg-white group-hover:bg-gray-50 ${orderActionsWidth.cell}`}>
                        <div className={`flex items-center justify-center gap-0.5 ${v2 ? "sm:justify-end sm:gap-0.5 [&>*]:sm:h-[34px] [&>*]:sm:w-[34px] [&>*]:sm:justify-center [&>*]:sm:rounded-md [&>*:hover]:sm:!bg-v2-muted [&_span]:sm:hidden" : "sm:justify-start sm:gap-3"}`}>
                          <Link prefetch={false}
                            href={`/admin/orders/${r.id}`}
                            title="Detay"
                            aria-label="Detay"
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-blue-600 hover:bg-blue-50 sm:hover:bg-transparent hover:text-blue-800 text-xs font-medium whitespace-nowrap"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                            </svg>
                            <span className="hidden sm:inline">Detay</span>
                          </Link>
                          {canEdit && (
                            <Link prefetch={false}
                              href={`/admin/orders/${r.id}?edit=1`}
                              title="Düzenle"
                              aria-label="Düzenle"
                              className="flex items-center gap-1 p-1 sm:p-0 rounded text-gray-500 hover:bg-gray-100 sm:hover:bg-transparent hover:text-gray-700 text-xs font-medium whitespace-nowrap"
                            >
                              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.5 19.5H4.5" />
                              </svg>
                              <span className="hidden sm:inline">Düzenle</span>
                            </Link>
                          )}
                          <Link prefetch={false}
                            href={`/?copyFrom=${r.id}`}
                            title="Aynı müşteri/işlem satırlarıyla, sadece plakayı değiştirerek yeni bir sipariş oluştur"
                            aria-label="Kopyala"
                            className="flex items-center gap-1 p-1 sm:p-0 rounded text-gray-500 hover:bg-gray-100 sm:hover:bg-transparent hover:text-gray-700 text-xs font-medium whitespace-nowrap"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 01-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 011.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 00-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 01-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 00-3.375-3.375h-1.5a1.125 1.125 0 01-1.125-1.125v-1.5a3.375 3.375 0 00-3.375-3.375H9.75" />
                            </svg>
                            <span className="hidden sm:inline">Kopyala</span>
                          </Link>
                          {canDelete && (
                            <button
                              onClick={() => deleteOrder(r.id)}
                              disabled={deletingId === r.id}
                              title="Sil"
                              aria-label="Sil"
                              className="flex items-center gap-1 p-1 sm:p-0 rounded text-red-500 hover:bg-red-50 sm:hover:bg-transparent hover:text-red-700 disabled:opacity-40 text-xs font-medium whitespace-nowrap"
                            >
                              {deletingId === r.id ? (
                                <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={3} />
                                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                                </svg>
                              ) : (
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                                </svg>
                              )}
                              <span className="hidden sm:inline">{deletingId === r.id ? "Siliniyor..." : "Sil"}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </StickyScrollX>
      </div>

      {/* Pagination */}
      <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-gray-600">
        <div className="flex items-center gap-3">
          <span>
            {total === 0 ? 0 : (page - 1) * limit + 1}–{Math.min(page * limit, total)} / {total} satır
          </span>
          <label className="flex items-center gap-1.5 text-xs text-gray-500">
            Sayfa başına
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="border border-gray-300 rounded px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {[20, 50, 100, 200, 500].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
        {total > limit && (
          <div className="flex gap-1 overflow-x-auto">
            <button aria-label="İlk sayfa"
              onClick={() => setPage(1)}
              disabled={page === 1}
              className="px-2 py-1 rounded border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              «
            </button>
            <button aria-label="Önceki sayfa"
              onClick={() => setPage((p) => p - 1)}
              disabled={page === 1}
              className="px-3 py-1 rounded border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ‹
            </button>
            {Array.from({ length: Math.ceil(total / limit) }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === Math.ceil(total / limit) || Math.abs(p - page) <= 2)
              .reduce<(number | "…")[]>((acc, p, i, arr) => {
                if (i > 0 && p - (arr[i - 1] as number) > 1) acc.push("…");
                acc.push(p);
                return acc;
              }, [])
              .map((p, i) =>
                p === "…" ? (
                  <span key={`ellipsis-${i}`} className="px-2 py-1 text-gray-400">…</span>
                ) : (
                  <button
                    key={p}
                    onClick={() => setPage(p as number)}
                    aria-current={page === p ? "page" : undefined}
                    className={`px-3 py-1 rounded border ${page === p
                      ? "bg-blue-600 text-white border-blue-600"
                      : "border-gray-300 hover:bg-gray-100"
                      }`}
                  >
                    {p}
                  </button>
                )
              )}
            <button aria-label="Sonraki sayfa"
              onClick={() => setPage((p) => p + 1)}
              disabled={page * limit >= total}
              className="px-3 py-1 rounded border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ›
            </button>
            <button aria-label="Son sayfa"
              onClick={() => setPage(Math.ceil(total / limit))}
              disabled={page * limit >= total}
              className="px-2 py-1 rounded border border-gray-300 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              »
            </button>
          </div>
        )}
      </div>

      {/* Import Loading Overlay */}
      {importing && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl shadow-xl p-6 w-full max-w-sm text-center">
            <svg className="w-8 h-8 mx-auto mb-4 text-blue-600 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            <p className="text-sm font-medium text-gray-700 mb-1">
              {importStage === "reading" ? "Excel dosyası okunuyor..." : "Siparişler içe aktarılıyor..."}
            </p>
            {importStage === "uploading" && importProgress.total > 0 && (
              <>
                <p className="text-xs text-gray-400 mb-3">
                  {importProgress.current} / {importProgress.total} sipariş
                </p>
                <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-600 rounded-full transition-all duration-300 ease-out"
                    style={{ width: `${Math.round((importProgress.current / importProgress.total) * 100)}%` }}
                  />
                </div>
                <p className="text-xs text-gray-400 mt-2">
                  %{Math.round((importProgress.current / importProgress.total) * 100)}
                </p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
