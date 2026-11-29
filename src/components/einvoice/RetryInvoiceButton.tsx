"use client";

import { useState } from "react";
import { usePermission } from "@/app/admin/AuthContext";
import { useToast } from "@/components/ToastProvider";

// Hatalı faturanın "Tekrar Dene" düğmesi — sipariş kartı dışındaki listeler
// (Faturalar sayfası, Cari Ekstre'deki e-Fatura bölümü) için. Fatura kaldığı
// adımdan sürer; sonrasını (işlenirken yoklama) liste kendisi yapar.
export function RetryInvoiceButton({ invoiceId, onDone }: { invoiceId: number; onDone: () => void }) {
  const canIssue = usePermission("invoices.issue");
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!canIssue) return null;

  async function retry() {
    setBusy(true);
    try {
      const r = await fetch(`/api/invoices/${invoiceId}/retry`, { method: "POST" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "İşlem başarısız.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "İşlem başarısız.");
    } finally {
      setBusy(false);
      onDone();
    }
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={retry}
      className="inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-v2-line bg-v2-surface px-3 text-xs font-medium text-v2-fg hover:bg-v2-muted disabled:opacity-50"
    >
      {busy ? "Deneniyor..." : "Tekrar Dene"}
    </button>
  );
}
