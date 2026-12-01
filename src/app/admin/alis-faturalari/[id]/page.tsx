"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useViewGuard, usePermission } from "../../AuthContext";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { invalidateAfter, usePurchaseBill } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { fmtDay } from "@/components/employee/format";

// Alış faturası detayı. Düzenleme yok (cari/stok tutarlılığı için): hatalı
// fatura silinip yeniden girilir; silmek stoğu, masrafı ve cariyi geri alır.

interface BillLine {
  position: number; description: string; product_id: number | null; product_code: string | null; quantity: number;
  unit_price: number; vat_rate: number; line_net: number; line_vat: number; expense_category: string | null; in_stock: boolean;
}
interface Bill {
  id: number; supplier_id: number; supplier_name: string; mode: "kalemli" | "hizli"; invoice_no: string | null;
  issue_date: string; due_date: string; description: string | null; net_total: number; vat_total: number; gross_total: number;
  expense_category: string | null; created_by_name: string | null; lines: BillLine[];
  remaining: number; overdue: boolean; payment_status: "paid" | "partial" | "overdue" | "unpaid";
}

const STATUS = {
  paid: { text: "Ödendi", cls: "bg-green-100 text-green-800" },
  partial: { text: "Kısmen ödendi", cls: "bg-amber-100 text-amber-800" },
  overdue: { text: "Vadesi geçti", cls: "bg-red-100 text-red-700" },
  unpaid: { text: "Ödenecek", cls: "bg-blue-100 text-blue-800" },
} as const;

export default function PurchaseBillPage() {
  const allowed = useViewGuard("purchases");
  const canDelete = usePermission("purchases.delete");
  const canViewSupplier = usePermission("suppliers.view");
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const { data: b, isLoading, error } = usePurchaseBill<Bill>(id);

  if (!allowed) return null;
  if (isLoading) return <p className="p-8 text-center text-v2-fg-muted">Yükleniyor…</p>;
  if (error || !b) return <p className="p-8 text-center text-red-600">Fatura bulunamadı.</p>;

  async function remove() {
    const stock = b!.lines.filter((l) => l.in_stock).reduce((t, l) => t + l.quantity, 0);
    if (!(await confirm({
      title: "Faturayı sil",
      message: `${b!.supplier_name}${b!.invoice_no ? ` ${b!.invoice_no}` : ""} faturası silinsin mi? Cari borcu${stock > 0 ? `, stoğa giren ${stock} adet` : ""} ve faturadan gelen masraflar geri alınır. Faturayla birlikte girilen ödeme de silinir.`,
      confirmText: "Sil", variant: "danger",
    }))) return;
    const r = await fetch(`/api/purchase-bills/${b!.id}`, { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast.error(d.error || "Silinemedi."); return; }
    toast.success("Fatura silindi.");
    await invalidateAfter(queryClient, "purchase");
    router.push("/admin/alis-faturalari");
  }

  const st = STATUS[b.payment_status];
  return (
    <div className="max-w-5xl">
      <Link prefetch={false} href="/admin/alis-faturalari" className="text-sm text-blue-700 hover:underline">← Alış Faturaları</Link>
      <header className="mb-5 mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-v2-fg">{b.invoice_no || "Alış faturası"}</h1>
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.cls}`}>{st.text}</span>
          </div>
          <p className="mt-1 text-sm text-v2-fg-muted">
            {canViewSupplier
              ? <Link prefetch={false} href={`/admin/suppliers/${b.supplier_id}`} className="font-medium text-blue-700 hover:underline">{b.supplier_name}</Link>
              : b.supplier_name}
            {" · "}{fmtDay(b.issue_date)} · vade {fmtDay(b.due_date)}
            {b.created_by_name && ` · giren ${b.created_by_name}`}
          </p>
          {b.description && <p className="mt-1 text-sm text-v2-fg">{b.description}</p>}
        </div>
        {canDelete && <button type="button" onClick={remove} className="h-10 rounded-lg border border-red-200 bg-v2-surface px-4 text-sm font-semibold text-red-600 hover:bg-red-50">Faturayı Sil</button>}
      </header>

      <section className="overflow-hidden rounded-xl border border-v2-line bg-v2-surface">
        {b.mode === "kalemli" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                <tr>
                  <th className="px-4 py-3 font-semibold">Ürün / hizmet</th><th className="px-4 py-3 font-semibold">Nereye</th>
                  <th className="px-4 py-3 text-right font-semibold">Miktar</th><th className="px-4 py-3 text-right font-semibold">Birim (KDV hariç)</th>
                  <th className="px-4 py-3 text-right font-semibold">KDV</th><th className="px-4 py-3 text-right font-semibold">Toplam</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-v2-line">
                {b.lines.map((l) => (
                  <tr key={l.position}>
                    <td className="px-4 py-3">{l.description}</td>
                    <td className="px-4 py-3">
                      {l.in_stock
                        ? <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">Stok{l.product_code ? ` · ${l.product_code}` : ""}</span>
                        : <span className="rounded-full bg-v2-muted px-2.5 py-0.5 text-xs font-semibold text-v2-fg-muted">Masraf · {l.expense_category}</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{l.quantity.toLocaleString("tr-TR")}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(l.unit_price)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-v2-fg-muted">%{l.vat_rate} · {formatCurrency(l.line_vat)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatCurrency(l.line_net + l.line_vat)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-5 text-sm text-v2-fg-muted">Hızlı giriş · tamamı <b className="text-v2-fg">{b.expense_category}</b> masrafı olarak işlendi.</p>
        )}
        <dl className="ml-auto grid max-w-sm grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 border-t border-v2-line p-4 text-sm">
          <dt className="text-v2-fg-muted">Ara toplam</dt><dd className="text-right tabular-nums">{formatCurrency(b.net_total)}</dd>
          <dt className="text-v2-fg-muted">KDV</dt><dd className="text-right tabular-nums">{formatCurrency(b.vat_total)}</dd>
          <dt className="border-t border-v2-line pt-2 font-bold">Genel toplam</dt><dd className="border-t border-v2-line pt-2 text-right font-bold tabular-nums">{formatCurrency(b.gross_total)}</dd>
          {b.payment_status !== "paid" && (<><dt className={b.overdue ? "text-red-700" : "text-v2-fg-muted"}>Kalan borç</dt><dd className={`text-right font-semibold tabular-nums ${b.overdue ? "text-red-700" : ""}`}>{formatCurrency(b.remaining)}</dd></>)}
        </dl>
      </section>
      <p className="mt-3 text-xs text-v2-fg-muted">Ödemeler tedarikçi kartından yapılır ve en eski açık faturadan düşer. Fatura düzenlenemez; hatalıysa silip yeniden girin.</p>
    </div>
  );
}
