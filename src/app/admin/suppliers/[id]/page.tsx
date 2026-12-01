"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useViewGuard, usePermission } from "../../AuthContext";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { CopyBox } from "@/components/CopyBox";
import { invalidateAfter, useSupplierCard } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { formatIban } from "@/lib/employees";
import { SUPPLIER_ENTRY_LABELS } from "@/lib/purchases";
import { STATUS_LABELS, fmtDay } from "@/components/employee/format";
import { SupplierFormDialog, type SupplierFormValue } from "@/components/supplier/SupplierFormDialog";
import { SupplierEntryDialog } from "@/components/supplier/SupplierEntryDialog";

// Tedarikçi kartı (bkz. docs/on-muhasebe-tasarim.md §5): açık faturalar (FIFO),
// ekstre, ödeme ve açılış bakiyesi. Mail Order tahsilatları ekstrede görünür.

interface OpenItem {
  key: string; kind: string; purchase_bill_id: number | null; invoice_no: string | null; description: string | null;
  entry_date: string; due_date: string | null; amount: number; remaining: number; overdue: boolean;
}
interface StatementRow {
  key: string; kind: string; direction: 1 | -1; amount: number; entry_date: string; description: string | null;
  payment_type: string | null; kasa_name: string | null; purchase_bill_id: number | null; invoice_no: string | null;
  order_id: number | null; deletable: boolean; balance_after: number;
}
interface CardResponse {
  supplier: SupplierFormValue & { id: number };
  summary: { balance: number; overdue: number; payable: number; advance: number; status: keyof typeof STATUS_LABELS };
  open_items: OpenItem[];
  statement: StatementRow[];
  statement_total: number;
  payment_options: string[];
}

export default function SupplierCardPage() {
  const allowed = useViewGuard("suppliers");
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const canEdit = usePermission("suppliers.edit");
  const canDelete = usePermission("suppliers.delete");
  const canPay = usePermission("suppliers.manage_balance");
  const canCreateBill = usePermission("purchases.create");
  const [tab, setTab] = useState<"open" | "statement">("open");
  const [dialog, setDialog] = useState<null | "edit" | "payment" | "opening">(null);
  const { data, isLoading, error } = useSupplierCard<CardResponse>(id);

  if (!allowed) return null;
  if (isLoading) return <p className="p-8 text-center text-v2-fg-muted">Yükleniyor…</p>;
  if (error || !data) return <p className="p-8 text-center text-red-600">Tedarikçi bulunamadı.</p>;
  const { supplier: s, summary, open_items: open, statement } = data;
  const hasLedger = statement.length > 0;

  async function refresh() {
    await invalidateAfter(queryClient, "purchase");
  }

  async function deleteEntry(row: StatementRow) {
    if (!(await confirm({
      title: "Kaydı sil",
      message: `${fmtDay(row.entry_date)} tarihli ${formatCurrency(row.amount)} ${SUPPLIER_ENTRY_LABELS[row.kind].toLocaleLowerCase("tr-TR")} silinsin mi?`,
      confirmText: "Sil", variant: "danger",
    }))) return;
    const r = await fetch(`/api/suppliers/${s.id}/entries/${row.key.slice(2)}`, { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast.error(d.error || "Silinemedi."); return; }
    toast.success("Kayıt silindi.");
    await refresh();
  }

  async function deleteSupplier() {
    if (!(await confirm({ title: "Tedarikçiyi sil", message: `${s.name} silinsin mi?`, confirmText: "Sil", variant: "danger" }))) return;
    const r = await fetch(`/api/suppliers/${s.id}`, { method: "DELETE" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { toast.error(d.error || "Silinemedi."); return; }
    await refresh();
    router.push("/admin/suppliers");
  }

  const st = STATUS_LABELS[summary.status];
  return (
    <div className="max-w-6xl">
      <Link prefetch={false} href="/admin/suppliers" className="text-sm text-blue-700 hover:underline">← Tedarikçiler</Link>
      <header className="mb-5 mt-2 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-v2-fg">{s.name}</h1>
            {st.text && <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${st.cls}`}>{summary.status === "advance" ? "Avans verildi" : st.text}</span>}
          </div>
          <p className="mt-1 text-sm text-v2-fg-muted">{[s.phone, s.email, s.contact_name].filter(Boolean).join(" · ") || "İletişim bilgisi yok"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && <button type="button" onClick={() => setDialog("edit")} className="h-10 rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">Düzenle</button>}
          {canDelete && !hasLedger && <button type="button" onClick={deleteSupplier} className="h-10 rounded-lg border border-red-200 bg-v2-surface px-4 text-sm font-semibold text-red-600 hover:bg-red-50">Sil</button>}
          {canPay && <button type="button" onClick={() => setDialog("opening")} className="h-10 rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">Açılış Bakiyesi</button>}
          {canCreateBill && (
            <Link prefetch={false} href={`/admin/alis-faturalari/yeni?supplier_id=${s.id}`} className="inline-flex h-10 items-center rounded-lg border border-blue-600 bg-v2-surface px-4 text-sm font-semibold text-blue-700 hover:bg-blue-50">+ Alış Faturası</Link>
          )}
          {canPay && data.payment_options.length > 0 && (
            <button type="button" onClick={() => setDialog("payment")} className="h-10 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">Ödeme Yap</button>
          )}
        </div>
      </header>

      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-v2-line bg-v2-surface">
          <div className="flex gap-1 border-b border-v2-line px-3 pt-2" role="tablist">
            {([["open", `Açık kalemler (${open.length})`], ["statement", "Ekstre"]] as const).map(([k, l]) => (
              <button
                key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
                className={`h-10 border-b-2 px-3 text-sm ${tab === k ? "border-blue-600 font-semibold text-blue-700" : "border-transparent text-v2-fg-muted hover:text-v2-fg"}`}
              >
                {l}
              </button>
            ))}
          </div>

          {tab === "open" ? (
            open.length === 0 ? (
              <p className="p-8 text-center text-v2-fg-muted">{hasLedger ? "Açık fatura yok." : "Henüz kayıt yok. Alış faturası girin ya da açılış bakiyesini ekleyin."}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Kalem</th><th className="px-4 py-3 font-semibold">Tarih</th>
                      <th className="px-4 py-3 font-semibold">Vade</th><th className="px-4 py-3 text-right font-semibold">Tutar</th>
                      <th className="px-4 py-3 text-right font-semibold">Kalan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-v2-line">
                    {open.map((o) => (
                      <tr key={o.key}>
                        <td className="px-4 py-3">
                          {o.purchase_bill_id
                            ? <Link prefetch={false} href={`/admin/alis-faturalari/${o.purchase_bill_id}`} className="font-semibold text-blue-700 hover:underline">{o.invoice_no || "Alış faturası"}</Link>
                            : <span className="font-semibold">{SUPPLIER_ENTRY_LABELS[o.kind]}</span>}
                          {o.description && o.kind !== "FATURA" && <div className="text-xs text-v2-fg-muted">{o.description}</div>}
                        </td>
                        <td className="px-4 py-3 text-v2-fg-muted">{fmtDay(o.entry_date)}</td>
                        <td className="px-4 py-3">
                          {fmtDay(o.due_date)}
                          {o.overdue && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Gecikmiş</span>}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-v2-fg-muted">{formatCurrency(o.amount)}</td>
                        <td className={`px-4 py-3 text-right font-semibold tabular-nums ${o.overdue ? "text-red-700" : ""}`}>{formatCurrency(o.remaining)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : statement.length === 0 ? (
            <p className="p-8 text-center text-v2-fg-muted">Ekstrede kayıt yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Tarih</th><th className="px-4 py-3 font-semibold">İşlem</th>
                    <th className="px-4 py-3 font-semibold">Açıklama</th><th className="px-4 py-3 text-right font-semibold">Borç</th>
                    <th className="px-4 py-3 text-right font-semibold">Ödeme</th><th className="px-4 py-3 text-right font-semibold">Bakiye</th>
                    {canPay && <th className="px-4 py-3"><span className="sr-only">İşlem</span></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-v2-line">
                  {statement.map((r) => (
                    <tr key={r.key}>
                      <td className="whitespace-nowrap px-4 py-3 text-v2-fg-muted">{fmtDay(r.entry_date)}</td>
                      <td className="px-4 py-3">
                        {SUPPLIER_ENTRY_LABELS[r.kind]}
                        {r.payment_type && r.kind === "ODEME" && <span className="text-v2-fg-muted"> · {r.payment_type}</span>}
                      </td>
                      <td className="px-4 py-3 text-v2-fg-muted">
                        {r.purchase_bill_id
                          ? <Link prefetch={false} href={`/admin/alis-faturalari/${r.purchase_bill_id}`} className="text-blue-700 hover:underline">{r.description || "Alış faturası"}</Link>
                          : r.order_id
                          ? <Link prefetch={false} href={`/admin/orders/${r.order_id}`} className="text-blue-700 hover:underline">{r.description}</Link>
                          : (r.description || "—")}
                        {r.kasa_name && <span> · {r.kasa_name}</span>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">{r.direction === 1 ? formatCurrency(r.amount) : "—"}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-green-700">{r.direction === -1 ? formatCurrency(r.amount) : "—"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{formatCurrency(r.balance_after)}</td>
                      {canPay && (
                        <td className="px-4 py-3 text-right">
                          {r.deletable && <button type="button" onClick={() => deleteEntry(r)} className="text-xs font-medium text-red-600 hover:text-red-800">Sil</button>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {data.statement_total > statement.length && (
                <p className="border-t border-v2-line px-4 py-3 text-xs text-v2-fg-muted">Son {statement.length} hareket gösteriliyor (toplam {data.statement_total}); bakiyeler tüm geçmişe göre hesaplanır.</p>
              )}
            </div>
          )}
        </div>

        <aside className="flex w-full flex-col gap-4 lg:w-80">
          <section className="rounded-xl border border-v2-line bg-v2-surface p-4">
            <div className="text-xs text-v2-fg-muted">{summary.balance < -0.005 ? "Avans (alacağınız)" : "Bakiye (borcunuz)"}</div>
            <div className={`mt-1 text-2xl font-bold ${summary.balance < -0.005 ? "text-green-700" : "text-v2-fg"}`}>{formatCurrency(Math.abs(summary.balance))}</div>
            <div className="mt-3 grid grid-cols-2 gap-3 border-t border-v2-line pt-3">
              <div><div className="text-xs text-v2-fg-muted">Vadesi geçen</div><div className={`font-semibold ${summary.overdue > 0.005 ? "text-red-700" : ""}`}>{formatCurrency(summary.overdue)}</div></div>
              <div><div className="text-xs text-v2-fg-muted">Ödenecek</div><div className="font-semibold">{formatCurrency(summary.payable)}</div></div>
            </div>
          </section>
          <section className="flex flex-col gap-3 rounded-xl border border-v2-line bg-v2-surface p-4 text-sm">
            <h2 className="font-semibold text-v2-fg">Firma bilgileri</h2>
            <div><div className="text-xs text-v2-fg-muted">VKN / TCKN · Vergi dairesi</div><div>{[s.tax_no, s.tax_office].filter(Boolean).join(" · ") || "—"}</div></div>
            {s.iban ? <CopyBox label="IBAN" value={formatIban(s.iban)} compact /> : <div><div className="text-xs text-v2-fg-muted">IBAN</div><div>—</div></div>}
            <div><div className="text-xs text-v2-fg-muted">Vade</div><div>{s.payment_term_days != null ? `${s.payment_term_days} gün` : "—"}</div></div>
            {s.address && <div><div className="text-xs text-v2-fg-muted">Adres</div><div className="whitespace-pre-line">{s.address}</div></div>}
            {s.note && <div><div className="text-xs text-v2-fg-muted">Not</div><div className="whitespace-pre-line">{s.note}</div></div>}
          </section>
          <p className="text-xs text-v2-fg-muted">
            Siparişte &quot;{s.name} Mail Order&quot; ile alınan tahsilatlar bu tedarikçiye ödeme sayılır (cari başlangıcından itibaren).
          </p>
        </aside>
      </div>

      {dialog === "edit" && (
        <SupplierFormDialog initial={s} onClose={() => setDialog(null)} onSaved={async () => { setDialog(null); toast.success("Kaydedildi."); await refresh(); }} />
      )}
      {(dialog === "payment" || dialog === "opening") && (
        <SupplierEntryDialog
          mode={dialog === "payment" ? "payment" : "opening"} supplierId={s.id} supplierName={s.name} balance={summary.balance}
          paymentOptions={data.payment_options} onClose={() => setDialog(null)}
          onSaved={async () => { setDialog(null); toast.success("Kaydedildi."); await refresh(); }}
        />
      )}
    </div>
  );
}
