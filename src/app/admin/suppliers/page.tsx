"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useViewGuard, usePermission } from "../AuthContext";
import { trIncludes } from "@/lib/trSearch";
import { invalidateAfter, useSupplierBalances } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { STATUS_LABELS, fmtDay } from "@/components/employee/format";
import { SupplierFormDialog } from "@/components/supplier/SupplierFormDialog";

// Tedarikçiler (ön muhasebe, bkz. docs/on-muhasebe-tasarim.md): distribütöre
// borç, vadesi geçen ve bu hafta ödenecekler. Cari tedarikçi kartında.

interface SupplierRow {
  id: number; name: string; phone: string | null; tax_no: string | null; bill_count: number;
  balance: number; overdue: number; advance: number; open_items: number; next_due: string | null;
  status: keyof typeof STATUS_LABELS; has_ledger: boolean;
}
interface ListResponse {
  items: SupplierRow[];
  totals: { payable: number; overdue: number; advance: number; due_this_week: number };
}

const FILTERS = [
  { value: "", label: "Tümü" },
  { value: "payable", label: "Borcum olanlar" },
  { value: "overdue", label: "Vadesi geçen" },
  { value: "advance", label: "Avans verilen" },
] as const;

export default function SuppliersPage() {
  const allowed = useViewGuard("suppliers");
  const canCreate = usePermission("suppliers.create");
  const canCreateBill = usePermission("purchases.create");
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("");
  const [showForm, setShowForm] = useState(false);
  const { data, isLoading, error } = useSupplierBalances<ListResponse>(allowed);

  const items = useMemo(() => {
    const all = data?.items ?? [];
    return all
      .filter((s) => !search.trim() || trIncludes(s.name, search) || (s.tax_no ?? "").includes(search.trim()) || (s.phone ?? "").replace(/\s/g, "").includes(search.replace(/\s/g, "")))
      .filter((s) => filter === "" ? true : filter === "payable" ? s.balance > 0.005 : filter === "overdue" ? s.overdue > 0.005 : s.advance > 0.005)
      // Carisi olanlar önce, en büyük borç başta; kalanı ada göre.
      .sort((a, b) => Number(b.has_ledger) - Number(a.has_ledger) || b.balance - a.balance || a.name.localeCompare(b.name, "tr"));
  }, [data, search, filter]);

  if (!allowed) return null;
  const t = data?.totals;

  return (
    <div className="max-w-6xl">
      <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-v2-fg">Tedarikçiler</h1>
          <p className="mt-0.5 text-sm text-v2-fg-muted">Distribütörlere borcunuz, açık faturalar ve vadeler.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canCreate && (
            <button type="button" onClick={() => setShowForm(true)} className="inline-flex h-11 items-center rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">
              Yeni Tedarikçi
            </button>
          )}
          {canCreateBill && (
            <Link prefetch={false} href="/admin/alis-faturalari/yeni" className="inline-flex h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
              + Alış Faturası Gir
            </Link>
          )}
        </div>
      </header>

      <section aria-label="Özet" className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-v2-line bg-v2-surface p-4">
          <div className="text-xs text-v2-fg-muted">Toplam borç</div>
          <div className="mt-1 text-xl font-bold text-v2-fg">{formatCurrency(t?.payable ?? 0)}</div>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4">
          <div className="text-xs text-red-700">Vadesi geçen</div>
          <div className="mt-1 text-xl font-bold text-red-700">{formatCurrency(t?.overdue ?? 0)}</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="text-xs text-amber-800">7 gün içinde vadesi gelen</div>
          <div className="mt-1 text-xl font-bold text-amber-800">{formatCurrency(t?.due_this_week ?? 0)}</div>
        </div>
        <div className="rounded-xl border border-v2-line bg-v2-surface p-4">
          <div className="text-xs text-v2-fg-muted">Verilen avans</div>
          <div className="mt-1 text-xl font-bold text-v2-fg">{formatCurrency(t?.advance ?? 0)}</div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-v2-line bg-v2-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-v2-line p-3">
          <label className="min-w-[220px] flex-1">
            <span className="sr-only">Tedarikçi ara</span>
            <input
              type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Unvan, VKN veya telefon ara…"
              className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </label>
          {FILTERS.map((f) => (
            <button
              key={f.value} type="button" onClick={() => setFilter(f.value)} aria-pressed={filter === f.value}
              className={`h-9 rounded-full border px-3 text-sm ${filter === f.value ? "border-blue-600 bg-blue-50 font-semibold text-blue-700" : "border-v2-line text-v2-fg-muted hover:bg-v2-muted"}`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {isLoading ? (
          <p className="p-8 text-center text-v2-fg-muted">Yükleniyor…</p>
        ) : error ? (
          <p className="p-8 text-center text-red-600">Liste yüklenemedi.</p>
        ) : items.length === 0 ? (
          <p className="p-8 text-center text-v2-fg-muted">{search || filter ? "Eşleşen tedarikçi yok." : "Henüz tedarikçi yok. İlk alış faturasını girdiğinizde tedarikçi de eklenir."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tedarikçi</th>
                  <th className="px-4 py-3 font-semibold">VKN</th>
                  <th className="px-4 py-3 font-semibold">Açık kalem</th>
                  <th className="px-4 py-3 font-semibold">En yakın vade</th>
                  <th className="px-4 py-3 font-semibold">Durum</th>
                  <th className="px-4 py-3 text-right font-semibold">Bakiye</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-v2-line">
                {items.map((s) => {
                  const st = STATUS_LABELS[s.status];
                  return (
                    <tr key={s.id} onClick={() => router.push(`/admin/suppliers/${s.id}`)} className="cursor-pointer hover:bg-v2-muted">
                      <td className="px-4 py-3">
                        <Link prefetch={false} href={`/admin/suppliers/${s.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-v2-fg hover:text-blue-700">{s.name}</Link>
                        {s.phone && <div className="text-xs text-v2-fg-muted">{s.phone}</div>}
                      </td>
                      <td className="px-4 py-3 text-v2-fg-muted">{s.tax_no || "—"}</td>
                      <td className="px-4 py-3 text-v2-fg-muted">{s.has_ledger ? s.open_items : "—"}</td>
                      <td className="px-4 py-3 text-v2-fg-muted">{fmtDay(s.next_due)}</td>
                      <td className="px-4 py-3">
                        {st.text && <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.cls}`}>{s.status === "advance" ? "Avans verildi" : st.text}</span>}
                      </td>
                      <td className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${s.balance < -0.005 ? "text-green-700" : "text-v2-fg"}`}>
                        {s.has_ledger ? formatCurrency(s.balance) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showForm && (
        <SupplierFormDialog
          initial={null}
          onClose={() => setShowForm(false)}
          onSaved={async (id) => {
            setShowForm(false);
            await invalidateAfter(queryClient, "purchase");
            router.push(`/admin/suppliers/${id}`);
          }}
        />
      )}
    </div>
  );
}
