"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth, useViewGuard } from "../../AuthContext";
import { useToast } from "@/components/ToastProvider";
import { isEmployeesEnabled } from "@/lib/modules";
import { useConfirm } from "@/components/ConfirmProvider";
import { CopyBox } from "@/components/CopyBox";
import { invalidateAfter, useEmployee } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { ENTRY_KIND_LABELS, formatIban, type EmployeeEntryKind } from "@/lib/employees";
import { EmployeeFormDialog, type EmployeeFormValues } from "@/components/employee/EmployeeFormDialog";
import { EntryDialog } from "@/components/employee/EntryDialog";
import { STATUS_LABELS, fmtDay, initials } from "@/components/employee/format";

// Çalışan detayı (bkz. docs/calisanlar-tasarim.md §5.3): bilgiler, bakiye
// kartı, açık kalemler ↔ hareketler, ödeme / maaş-prim ekleme, arşiv, silme.

interface Entry {
  id: number; kind: EmployeeEntryKind; amount: number; entry_date: string; due_date: string | null;
  description: string | null; payment_type: string | null; kasa_name: string | null; balance_after: number;
}
interface OpenItem { id: number; kind: EmployeeEntryKind; description: string | null; entry_date: string; due_date: string | null; amount: number; remaining: number; overdue: boolean }
interface Detail {
  employee: EmployeeFormValues & { id: number; archived_at: string | null };
  summary: { balance: number; overdue: number; payable: number; advance: number; openItems: OpenItem[]; status: keyof typeof STATUS_LABELS };
  entries: Entry[];
  payment_options: string[];
  users: { id: number; username: string }[];
}

export default function EmployeeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const allowed = useViewGuard("employees");
  const { user } = useAuth();
  // Modül yalnızca Yönetici'ye açık (useViewGuard personeli geri gönderir).
  const canEdit = true;
  const canDelete = true;
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const { data, error, isLoading } = useEmployee<Detail>(id);
  const [tab, setTab] = useState<"open" | "history">("open");
  const [dialog, setDialog] = useState<"edit" | "payment" | "accrual" | null>(null);
  const [busy, setBusy] = useState(false);

  if (!allowed) return null;
  // Kapatılabilir modül (src/lib/modules.ts) — menüde zaten gizli; adres elle açılırsa.
  if (user && !isEmployeesEnabled({ addons: user.addons })) {
    return <div className="rounded-xl border border-v2-line bg-v2-surface p-8 text-center text-v2-fg-muted">Çalışanlar modülü firmanızda açık değil.</div>;
  }
  if (error) return <div className="rounded-xl border border-v2-line bg-v2-surface p-8 text-center text-v2-fg-muted">Çalışan bulunamadı.</div>;
  if (isLoading || !data) return <div className="py-12 text-center text-v2-fg-muted">Yükleniyor...</div>;

  const { employee, summary, entries } = data;
  const canBalance = true;
  const archived = !!employee.archived_at;

  const refresh = () => invalidateAfter(queryClient, "employee");

  async function toggleArchive() {
    if (!archived) {
      // Bakiyesi sıfır değilken de arşivlenebilir (kullanıcı kararı) — uyarıyla.
      const note = summary.balance > 0.005
        ? `${employee.name} için hâlâ ${formatCurrency(summary.balance)} ödenecek görünüyor. `
        : summary.balance < -0.005
        ? `${employee.name}'de ${formatCurrency(-summary.balance)} avans görünüyor. `
        : "";
      const ok = await confirm({
        title: "Çalışanı arşivle",
        message: `${note}Arşivlenen çalışan listede görünmez ve sabit maaşı üretilmez; kayıtları silinmez, Arşivdekiler'den ödeme girebilirsiniz. Arşivlensin mi?`,
        confirmText: "Arşivle",
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/employees/${employee.id}/archive`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ archived: !archived }),
      });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "İşlem yapılamadı.");
      toast.success(archived ? "Çalışan arşivden çıkarıldı." : "Çalışan arşivlendi.");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Hata oluştu.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (entries.length > 0) {
      toast.error("Bu çalışanın maaş/ödeme kayıtları var; silmek yerine arşivleyin.");
      return;
    }
    if (!(await confirm({ title: "Çalışanı sil", message: `${employee.name} silinsin mi? Bu işlem geri alınamaz.`, confirmText: "Sil", variant: "danger" }))) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/employees/${employee.id}`, { method: "DELETE" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Silinemedi.");
      toast.success("Çalışan silindi.");
      await refresh();
      router.push("/admin/calisanlar");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Hata oluştu.");
      setBusy(false);
    }
  }

  async function deleteEntry(e: Entry) {
    const what = `${ENTRY_KIND_LABELS[e.kind]} · ${fmtDay(e.entry_date)} · ${formatCurrency(e.amount)}`;
    if (!(await confirm({
      title: "Kaydı sil",
      message: `${what} silinsin mi?${e.kind === "ODEME" ? " Kasa hareketi de kalkar." : ""}`,
      confirmText: "Sil", variant: "danger",
    }))) return;
    try {
      const r = await fetch(`/api/employees/${employee.id}/entries/${e.id}`, { method: "DELETE" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Silinemedi.");
      toast.success("Kayıt silindi.");
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    }
  }

  const cards = [
    { label: "Gecikmiş", value: summary.overdue, tone: summary.overdue > 0.005 ? "text-red-600" : "text-v2-fg", sub: "Vadesi geçmiş" },
    { label: "Ödenecek", value: summary.payable, tone: "text-v2-fg", sub: "Vadesi gelmemiş" },
    { label: "Avans", value: summary.advance, tone: summary.advance > 0.005 ? "text-blue-600" : "text-v2-fg", sub: "Fazla ödenen" },
    {
      label: "Bakiye", value: Math.abs(summary.balance), tone: "text-v2-fg",
      sub: summary.balance > 0.005 ? "Çalışana borcunuz" : summary.balance < -0.005 ? "Çalışanda avans" : "Hesap kapalı",
    },
  ];
  const status = STATUS_LABELS[summary.status];
  const info: [string, React.ReactNode][] = [
    ["Telefon", employee.phone ? <a href={`tel:${employee.phone}`} className="text-v2-link">{employee.phone}</a> : null],
    ["E-posta", employee.email],
    ["TC Kimlik No", employee.tckn],
    ["İşe Giriş", employee.start_date ? fmtDay(employee.start_date) : null],
    ["İşten Çıkış", employee.end_date ? fmtDay(employee.end_date) : null],
    ["Sabit Maaş", employee.monthly_salary != null ? `${formatCurrency(employee.monthly_salary)} · ödeme günü ${employee.salary_due_day}` : null],
    ["Panel Kullanıcısı", employee.user_id != null ? data.users.find((u) => u.id === employee.user_id)?.username ?? "—" : null],
  ];

  return (
    <div className="max-w-5xl">
      <Link prefetch={false} href="/admin/calisanlar" className="mb-3 inline-block text-sm text-v2-link hover:underline">← Çalışanlar</Link>
      <header className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-v2-primary-soft text-base font-bold text-v2-info-fg">{initials(employee.name)}</span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-v2-fg [overflow-wrap:anywhere]">{employee.name}</h1>
              {archived && <span className="rounded-md bg-v2-muted px-2 py-0.5 text-xs font-semibold text-v2-fg-muted">Arşivde</span>}
              {status.text && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${status.cls}`}>{status.text}</span>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 self-start">
          {canBalance && (
            <>
              <button type="button" onClick={() => setDialog("accrual")} className="inline-flex h-11 items-center rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">
                Maaş / Prim Ekle
              </button>
              <button type="button" onClick={() => setDialog("payment")} className="inline-flex h-11 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700">
                Ödeme / Avans Ver
              </button>
            </>
          )}
          {canEdit && (
            <button type="button" onClick={() => setDialog("edit")} className="inline-flex h-11 items-center rounded-lg border border-v2-line bg-v2-surface px-4 text-sm font-semibold text-v2-fg hover:bg-v2-muted">
              Düzenle
            </button>
          )}
        </div>
      </header>

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div key={c.label} className="flex flex-col gap-1 rounded-xl border border-v2-line bg-v2-surface p-4 shadow-sm">
            <span className="text-[13px] text-v2-fg-muted">{c.label}</span>
            <span className={`text-xl font-bold tabular-nums ${c.tone}`}>{formatCurrency(c.value)}</span>
            <span className="text-xs text-v2-fg-subtle">{c.sub}</span>
          </div>
        ))}
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-v2-line bg-v2-surface p-5 shadow-sm lg:col-span-1">
          <h2 className="mb-3 text-[15px] font-semibold text-v2-fg">Bilgiler</h2>
          <dl className="space-y-2 text-sm">
            {info.filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-v2-fg-muted">{k}</dt>
                <dd className="text-right text-v2-fg [overflow-wrap:anywhere]">{v}</dd>
              </div>
            ))}
            {info.every(([, v]) => !v) && !employee.iban && <p className="text-v2-fg-muted">Ek bilgi girilmemiş.</p>}
          </dl>
          {employee.iban && (
            <div className="mt-3">
              <CopyBox label="IBAN" value={formatIban(employee.iban)} compact />
            </div>
          )}
          {employee.note && <p className="mt-3 whitespace-pre-wrap rounded-lg bg-v2-surface-2 px-3 py-2 text-sm text-v2-fg-muted">{employee.note}</p>}
          {(canEdit || canDelete) && (
            <div className="mt-4 flex flex-wrap gap-4 border-t border-v2-line pt-3 text-sm">
              {canEdit && (
                <button type="button" disabled={busy} onClick={toggleArchive} className="font-semibold text-v2-link hover:underline disabled:opacity-40">
                  {archived ? "Arşivden çıkar" : "Arşivle"}
                </button>
              )}
              {canDelete && (
                <button type="button" disabled={busy} onClick={remove} className="font-semibold text-red-600 hover:underline disabled:opacity-40">Sil</button>
              )}
            </div>
          )}
        </section>

        <section className="min-w-0 overflow-clip rounded-xl border border-v2-line bg-v2-surface shadow-sm lg:col-span-2">
          <div className="flex gap-1 border-b border-v2-line px-3 pt-3" role="tablist">
            {([["open", `Açık Kalemler (${summary.openItems.length})`], ["history", `Hareketler (${entries.length})`]] as const).map(([key, text]) => (
              <button
                key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`rounded-t-lg px-3 py-2 text-sm font-semibold ${tab === key ? "border-b-2 border-blue-600 text-v2-fg" : "text-v2-fg-muted hover:text-v2-fg"}`}
              >
                {text}
              </button>
            ))}
          </div>

          {tab === "open" ? (
            summary.openItems.length === 0 ? (
              <p className="px-5 py-8 text-center text-sm text-v2-fg-muted">
                Ödenmemiş maaş ya da prim yok.{summary.advance > 0.005 ? ` ${formatCurrency(summary.advance)} avans sonraki maaştan düşülecek.` : ""}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-v2-line bg-v2-surface-2 text-left text-v2-fg-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Açıklama</th>
                      <th className="px-4 py-2.5 font-medium">Ödeneceği Tarih</th>
                      <th className="px-4 py-2.5 text-right font-medium">Tutar</th>
                      <th className="px-4 py-2.5 text-right font-medium">Kalan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-v2-line">
                    {summary.openItems.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-2.5 text-v2-fg">{o.description || ENTRY_KIND_LABELS[o.kind]}</td>
                        <td className={`whitespace-nowrap px-4 py-2.5 ${o.overdue ? "font-semibold text-red-600" : "text-v2-fg-muted"}`}>
                          {fmtDay(o.due_date)}{o.overdue ? " · gecikmiş" : ""}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-v2-fg-muted">{formatCurrency(o.amount)}</td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-semibold tabular-nums text-v2-fg">{formatCurrency(o.remaining)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : entries.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-v2-fg-muted">Henüz hareket yok.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-v2-line bg-v2-surface-2 text-left text-v2-fg-muted">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Tarih</th>
                    <th className="px-4 py-2.5 font-medium">Tür</th>
                    <th className="px-4 py-2.5 font-medium">Açıklama</th>
                    <th className="px-4 py-2.5 text-right font-medium">Tutar</th>
                    <th className="px-4 py-2.5 text-right font-medium">Bakiye</th>
                    {canBalance && <th className="px-4 py-2.5"></th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-v2-line">
                  {entries.map((e) => (
                    <tr key={e.id}>
                      <td className="whitespace-nowrap px-4 py-2.5 text-v2-fg-muted">{fmtDay(e.entry_date)}</td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-v2-fg">{ENTRY_KIND_LABELS[e.kind]}</td>
                      <td className="px-4 py-2.5 text-v2-fg-muted">
                        {e.description || "—"}
                        {e.kind === "ODEME" && <span className="block text-xs text-v2-fg-subtle">{e.payment_type}{e.kasa_name ? ` · ${e.kasa_name}` : ""}</span>}
                        {e.kind !== "ODEME" && e.due_date && <span className="block text-xs text-v2-fg-subtle">Ödenecek {fmtDay(e.due_date)}</span>}
                      </td>
                      <td className={`whitespace-nowrap px-4 py-2.5 text-right tabular-nums ${e.kind === "ODEME" ? "text-green-600" : "text-v2-fg"}`}>
                        {e.kind === "ODEME" ? "−" : "+"}{formatCurrency(e.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-v2-fg">
                        {formatCurrency(Math.abs(e.balance_after))}
                        <span className="block text-[11px] text-v2-fg-subtle">{e.balance_after > 0.005 ? "ödenecek" : e.balance_after < -0.005 ? "avans" : ""}</span>
                      </td>
                      {canBalance && (
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <button type="button" onClick={() => deleteEntry(e)} className="text-xs font-semibold text-red-600 hover:underline">Sil</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {dialog === "edit" && (
        <EmployeeFormDialog
          initial={employee}
          users={data.users}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); toast.success("Çalışan kaydedildi."); refresh(); }}
        />
      )}
      {(dialog === "payment" || dialog === "accrual") && (
        <EntryDialog
          mode={dialog}
          employeeId={employee.id}
          employeeName={employee.name}
          balance={summary.balance}
          paymentOptions={data.payment_options}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            toast.success(dialog === "payment" ? "Ödeme kaydedildi." : "Kayıt eklendi.");
            refresh();
          }}
        />
      )}
    </div>
  );
}
