"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useViewGuard, usePermission } from "../AuthContext";
import { usePurchaseBillList } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { fmtDay } from "@/components/employee/format";

// Alış faturaları (ön muhasebe). Ödeme durumu tedarikçi kartında ve fatura
// detayında (cari FIFO); liste tarih ve arama içindir.

interface BillRow {
  id: number; supplier_id: number; supplier_name: string; mode: "kalemli" | "hizli"; invoice_no: string | null;
  issue_date: string; due_date: string; description: string | null; net_total: number; vat_total: number;
  gross_total: number; stock_qty: number;
}
interface ListResponse { items: BillRow[]; total: number; page_size: number }

export default function PurchaseBillsPage() {
  const allowed = useViewGuard("purchases");
  const canCreate = usePermission("purchases.create");
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => { setQ(search.trim()); setOffset(0); }, 300);
    return () => clearTimeout(t);
  }, [search]);
  const params = new URLSearchParams({ q, from, to, offset: String(offset) }).toString();
  const { data, isLoading, error } = usePurchaseBillList<ListResponse>(params, allowed);

  if (!allowed) return null;
  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  const pageSize = data?.page_size ?? 50;
  const sum = items.reduce((t, b) => ({ gross: t.gross + b.gross_total, vat: t.vat + b.vat_total }), { gross: 0, vat: 0 });

  return (
    <div className="max-w-6xl">
      <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-v2-fg">Alış Faturaları</h1>
          <p className="mt-0.5 text-sm text-v2-fg-muted">Tedarikçilerden gelen faturalar; ürünler stoğa, diğer kalemler masrafa işlenir.</p>
        </div>
        {canCreate && (
          <Link prefetch={false} href="/admin/alis-faturalari/yeni" className="inline-flex h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">+ Alış Faturası Gir</Link>
        )}
      </header>

      <section className="overflow-hidden rounded-xl border border-v2-line bg-v2-surface">
        <div className="flex flex-wrap items-end gap-3 border-b border-v2-line p-3">
          <label className="min-w-[220px] flex-1">
            <span className="sr-only">Ara</span>
            <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Fatura no ya da tedarikçi ara…" className="h-10 w-full rounded-lg border border-gray-300 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          </label>
          <label className="text-xs text-v2-fg-muted">Başlangıç
            <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setOffset(0); }} className="mt-1 block h-10 rounded-lg border border-gray-300 px-2 text-sm text-v2-fg" />
          </label>
          <label className="text-xs text-v2-fg-muted">Bitiş
            <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setOffset(0); }} className="mt-1 block h-10 rounded-lg border border-gray-300 px-2 text-sm text-v2-fg" />
          </label>
        </div>

        {isLoading ? (
          <p className="p-8 text-center text-v2-fg-muted">Yükleniyor…</p>
        ) : error ? (
          <p className="p-8 text-center text-red-600">Liste yüklenemedi.</p>
        ) : items.length === 0 ? (
          <p className="p-8 text-center text-v2-fg-muted">{q || from || to ? "Eşleşen fatura yok." : "Henüz alış faturası girilmedi."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Tarih</th><th className="px-4 py-3 font-semibold">Tedarikçi</th>
                  <th className="px-4 py-3 font-semibold">Fatura no</th><th className="px-4 py-3 font-semibold">Vade</th>
                  <th className="px-4 py-3 font-semibold">Stok</th><th className="px-4 py-3 text-right font-semibold">KDV</th>
                  <th className="px-4 py-3 text-right font-semibold">Toplam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-v2-line">
                {items.map((b) => (
                  <tr key={b.id} onClick={() => router.push(`/admin/alis-faturalari/${b.id}`)} className="cursor-pointer hover:bg-v2-muted">
                    <td className="whitespace-nowrap px-4 py-3 text-v2-fg-muted">{fmtDay(b.issue_date)}</td>
                    <td className="px-4 py-3">
                      <Link prefetch={false} href={`/admin/alis-faturalari/${b.id}`} onClick={(e) => e.stopPropagation()} className="font-semibold text-v2-fg hover:text-blue-700">{b.supplier_name}</Link>
                      {b.description && <div className="text-xs text-v2-fg-muted">{b.description}</div>}
                    </td>
                    <td className="px-4 py-3 text-v2-fg-muted">{b.invoice_no || "—"}{b.mode === "hizli" && <span className="ml-2 rounded bg-v2-muted px-1.5 py-0.5 text-[10px] font-medium">Hızlı</span>}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-v2-fg-muted">{fmtDay(b.due_date)}</td>
                    <td className="px-4 py-3 text-v2-fg-muted">{b.stock_qty > 0 ? `${b.stock_qty} adet` : "—"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums text-v2-fg-muted">{formatCurrency(b.vat_total)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatCurrency(b.gross_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {items.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-v2-surface-2 px-4 py-3 text-sm text-v2-fg-muted">
            <span>{total} fatura{total > pageSize && ` · ${offset + 1}–${Math.min(offset + pageSize, total)} arası`}</span>
            <span>Bu sayfada KDV <b className="text-v2-fg">{formatCurrency(sum.vat)}</b> · Toplam <b className="text-v2-fg">{formatCurrency(sum.gross)}</b></span>
            {total > pageSize && (
              <span className="flex gap-2">
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))} className="h-9 rounded-lg border border-v2-line px-3 disabled:opacity-40">Önceki</button>
                <button type="button" disabled={offset + pageSize >= total} onClick={() => setOffset(offset + pageSize)} className="h-9 rounded-lg border border-v2-line px-3 disabled:opacity-40">Sonraki</button>
              </span>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
