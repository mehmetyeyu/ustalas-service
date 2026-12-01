"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth, useViewGuard } from "../AuthContext";
import { useToast } from "@/components/ToastProvider";
import { isEmployeesEnabled } from "@/lib/modules";
import { invalidateAfter, useEmployeeList } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { EmployeeFormDialog } from "@/components/employee/EmployeeFormDialog";
import { PayrollDialog } from "@/components/employee/PayrollDialog";
import { STATUS_LABELS, initials } from "@/components/employee/format";

// Çalışanlar listesi (bkz. docs/calisanlar-tasarim.md §5.1). Arama/filtre
// sunucuda (GET /api/employees); veriler TanStack önbelleğinde.

interface EmployeeRow {
  id: number; name: string; phone: string | null; email: string | null; monthly_salary: number | null;
  balance: number; overdue: number; advance: number; status: keyof typeof STATUS_LABELS;
}
interface ListResponse {
  items: EmployeeRow[];
  totals: { count: number; payable: number; advance: number };
  salary_expense_categories: string[];
  salary_recurring_templates: string[];
  users: { id: number; username: string }[];
}

const FILTERS = [
  { value: "", label: "Tümü" },
  { value: "payable_any", label: "Ödenecek olanlar" },
  { value: "overdue", label: "Gecikmiş" },
  { value: "advance", label: "Avansı olanlar" },
  { value: "none", label: "Bakiyesi olmayanlar" },
];
const WARNING_KEY = "employees_salary_warning_dismissed";

export default function EmployeesPage() {
  const allowed = useViewGuard("employees");
  const { user } = useAuth();
  // Modül yalnızca Yönetici'ye açık (useViewGuard personeli geri gönderir).
  const canCreate = true;
  const canManageBalance = true;
  const toast = useToast();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [archived, setArchived] = useState(false);
  const [sort, setSort] = useState<"balance" | "name">("balance");
  const [showForm, setShowForm] = useState(false);
  const [showPayroll, setShowPayroll] = useState(false);
  // Kapatılan uyarının içeriği saklanır: sonradan yeni bir maaş kategorisi ya
  // da maaş şablonu çıkarsa uyarı yeniden görünür.
  const [dismissedSig, setDismissedSig] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    try { setDismissedSig(localStorage.getItem(WARNING_KEY)); } catch { setDismissedSig(null); }
  }, []);
  // Yazarken her harfte istek atılmasın.
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const params = new URLSearchParams({ q, status, sort, ...(archived ? { archived: "1" } : {}) }).toString();
  const { data, isLoading, error } = useEmployeeList<ListResponse>(params, allowed);

  const salaryCategories = data?.salary_expense_categories ?? [];
  const salaryTemplates = data?.salary_recurring_templates ?? [];
  const salaryWarningSig = JSON.stringify([salaryCategories, salaryTemplates]);
  const salaryWarningVisible = dismissedSig !== undefined && (salaryCategories.length > 0 || salaryTemplates.length > 0)
    && dismissedSig !== salaryWarningSig;

  if (!allowed) return null;
  // Kapatılabilir modül (src/lib/modules.ts) — menüde zaten gizli; adres elle açılırsa.
  if (user && !isEmployeesEnabled({ addons: user.addons })) {
    return <div className="rounded-xl border border-v2-line bg-v2-surface p-8 text-center text-v2-fg-muted">Çalışanlar modülü firmanızda açık değil.</div>;
  }
  const items = data?.items ?? [];
  const filtered = q !== "" || status !== "";

  async function refresh() {
    await invalidateAfter(queryClient, "employee");
  }

  return (
    <div className="max-w-5xl">
      <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-v2-fg">Çalışanlar</h1>
          <p className="mt-0.5 text-sm text-v2-fg-muted">Maaş, prim, ödeme ve avans takibi.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManageBalance && !archived && (
            <button type="button" onClick={() => setShowPayroll(true)} className="inline-flex h-11 items-center rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">
              Bu Ayın Maaşlarını Ekle
            </button>
          )}
          {canCreate && (
            <button type="button" onClick={() => setShowForm(true)} className="inline-flex h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
              + Yeni Çalışan
            </button>
          )}
        </div>
      </header>

      {salaryWarningVisible && (
        <div role="status" className="relative mb-4 rounded-lg border border-amber-200 bg-amber-50 py-3 pl-4 pr-10 text-sm text-amber-800">
          <button
            type="button" aria-label="Uyarıyı kapat"
            onClick={() => { setDismissedSig(salaryWarningSig); try { localStorage.setItem(WARNING_KEY, salaryWarningSig); } catch { /* yoksay */ } }}
            className="absolute right-2 top-2 rounded-md p-1 text-amber-700 hover:bg-amber-100 hover:text-amber-900"
          >
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
          {salaryCategories.length > 0 && (
            <p>
              Masraflar&apos;da maaş kategorileri var ({salaryCategories.join(", ")}). Maaşları artık buradan girin ve
              Masraflar&apos;a ayrıca yazmayın; yoksa raporda iki kez gider sayılır. Eski masraf kayıtlarınız olduğu gibi kalır.
            </p>
          )}
          {salaryTemplates.length > 0 && (
            <p className={salaryCategories.length > 0 ? "mt-2" : undefined}>
              Sabit Giderler&apos;de aktif maaş şablonu var ({salaryTemplates.join(", ")}). Bunları Masraflar → Sabit Giderler&apos;den
              <b> Pasif Yap</b>ın; yoksa &quot;Sabit Giderleri Ekle&quot; her ay maaşı Masraflar&apos;a yeniden yazar.
            </p>
          )}
        </div>
      )}

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ad, telefon ya da e-posta ara..."
          aria-label="Çalışan ara"
          className="h-11 flex-1 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Bakiye durumu" className="h-11 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg">
          {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
        </select>
        <select value={sort} onChange={(e) => setSort(e.target.value as "balance" | "name")} aria-label="Sıralama" className="h-11 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg">
          <option value="balance">Bakiyeye göre</option>
          <option value="name">Ada göre</option>
        </select>
        <button
          type="button" onClick={() => setArchived((v) => !v)} aria-pressed={archived}
          className={`h-11 rounded-lg border px-3 text-sm font-medium ${archived ? "border-blue-600 bg-blue-50 text-blue-700" : "border-v2-line bg-v2-surface text-v2-fg hover:bg-v2-muted"}`}
        >
          {archived ? "Arşivdekiler" : "Arşivi göster"}
        </button>
      </div>

      <section className="overflow-clip rounded-xl border border-v2-line bg-v2-surface shadow-sm">
        {isLoading ? (
          <p className="px-5 py-10 text-center text-sm text-v2-fg-muted">Yükleniyor...</p>
        ) : error ? (
          <p className="px-5 py-10 text-center text-sm text-v2-fg-muted">Liste yüklenemedi.</p>
        ) : items.length === 0 ? (
          filtered ? (
            <div className="px-5 py-10 text-center text-sm text-v2-fg-muted">
              <p>Kriterlere uygun çalışan yok.</p>
              <button type="button" onClick={() => { setSearch(""); setQ(""); setStatus(""); }} className="mt-2 font-semibold text-v2-link hover:underline">Filtreyi temizle</button>
            </div>
          ) : archived ? (
            <p className="px-5 py-10 text-center text-sm text-v2-fg-muted">Arşivde çalışan yok.</p>
          ) : (
            <div className="px-5 py-12 text-center">
              <p className="text-base font-semibold text-v2-fg">Henüz çalışan eklenmemiş</p>
              <p className="mx-auto mt-1 max-w-md text-sm text-v2-fg-muted">
                Çalışanlarınızı ekleyin; maaş ve primleri tahakkuk ettirin, ödeme ve avansları kasadan takip edin.
              </p>
              {canCreate && (
                <button type="button" onClick={() => setShowForm(true)} className="mt-4 inline-flex h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
                  + Yeni Çalışan
                </button>
              )}
            </div>
          )
        ) : (
          <ul className="divide-y divide-v2-line">
            {items.map((e) => {
              const label = STATUS_LABELS[e.status];
              const shown = e.status === "advance" ? e.advance : Math.max(e.balance, 0);
              return (
                <li key={e.id}>
                  <Link prefetch={false} href={`/admin/calisanlar/${e.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-v2-muted/60">
                    <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-v2-primary-soft text-sm font-bold text-v2-info-fg">
                      {initials(e.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-v2-fg">{e.name}</span>
                      <span className="block truncate text-xs text-v2-fg-subtle">{e.phone || e.email || (e.monthly_salary ? `Sabit maaş ${formatCurrency(e.monthly_salary)}` : "—")}</span>
                    </span>
                    <span className="text-right">
                      <span className="block font-semibold tabular-nums text-v2-fg">{e.status === "none" ? "—" : formatCurrency(shown)}</span>
                      {label.text && <span className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${label.cls}`}>{label.text}</span>}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        {data && items.length > 0 && (
          <div className="flex flex-wrap justify-end gap-x-5 gap-y-1 border-t border-v2-line bg-v2-surface-2 px-4 py-2.5 text-sm text-v2-fg-muted">
            <span>{data.totals.count} çalışan</span>
            <span>Ödenecek <b className="tabular-nums text-v2-fg">{formatCurrency(data.totals.payable)}</b></span>
            <span>Avans <b className="tabular-nums text-v2-fg">{formatCurrency(data.totals.advance)}</b></span>
          </div>
        )}
      </section>

      {showForm && (
        <EmployeeFormDialog
          initial={null}
          users={data?.users ?? []}
          onClose={() => setShowForm(false)}
          onSaved={(_id, addAnother) => {
            toast.success("Çalışan kaydedildi.");
            if (!addAnother) setShowForm(false);
            refresh();
          }}
        />
      )}
      {showPayroll && (
        <PayrollDialog
          onClose={() => setShowPayroll(false)}
          onSaved={(added) => {
            setShowPayroll(false);
            toast.success(added > 0 ? `${added} maaş eklendi.` : "Seçilen ay için eklenecek maaş kalmamış.");
            refresh();
          }}
        />
      )}
    </div>
  );
}
