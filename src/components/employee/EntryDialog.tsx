"use client";

import { useMemo, useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { TRNumberInput } from "@/components/TRNumberInput";
import { KasaSelect } from "@/components/KasaSelect";
import { useKasalar } from "@/lib/queries";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";

// Ödeme / Avans Ver ya da Maaş / Prim Ekle (bkz. docs/calisanlar-tasarim.md §5.3).
// Ödemede kalan borç önerilir; fazlası avans olur ve bu açıkça söylenir.

const input = "w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500";
const label = "block text-sm font-medium text-gray-700 mb-1";

export function EntryDialog({
  mode, employeeId, employeeName, balance, paymentOptions, onClose, onSaved,
}: {
  mode: "payment" | "accrual";
  employeeId: number;
  employeeName: string;
  balance: number; // + ödenecek, - avans
  paymentOptions: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useDialog(onClose);
  const today = todayIstanbul();
  const [kind, setKind] = useState<"MAAS" | "PRIM">("MAAS");
  const [amount, setAmount] = useState(mode === "payment" && balance > 0 ? String(balance) : "");
  const [entryDate, setEntryDate] = useState(today);
  const [dueDate, setDueDate] = useState(today);
  const [description, setDescription] = useState("");
  const [paymentType, setPaymentType] = useState(paymentOptions.includes("Nakit") ? "Nakit" : paymentOptions[0] ?? "");
  const [kasaId, setKasaId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Personele ödeme TL — döviz kasaları seçicide görünmez.
  const kasalar = useKasalar().data;
  const kasaOptions = useMemo(() => (kasalar ?? []).filter((k) => k.currency === "TRY"), [kasalar]);

  const value = Number(amount) || 0;
  const owed = Math.max(balance, 0);
  const advancePart = mode === "payment" ? Math.max(value - owed, 0) : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/employees/${employeeId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "payment"
          ? { kind: "ODEME", amount, entry_date: entryDate, description, payment_type: paymentType, kasa_id: kasaId }
          : { kind, amount, entry_date: entryDate, due_date: dueDate, description }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Kaydedilemedi."); return; }
      onSaved();
    } catch {
      setError("Bağlantı hatası, tekrar deneyin.");
    } finally {
      setSaving(false);
    }
  }

  const title = mode === "payment" ? "Ödeme / Avans Ver" : "Maaş / Prim Ekle";
  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-bold text-gray-800">{title}</h2>
        <p className="mb-4 text-sm text-gray-500">
          {employeeName}
          {balance > 0.005 && ` · Ödenecek ${formatCurrency(balance)}`}
          {balance < -0.005 && ` · Avans ${formatCurrency(-balance)}`}
        </p>

        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="space-y-4">
          {mode === "accrual" && (
            <div className="flex gap-2" role="radiogroup" aria-label="Tür">
              {(["MAAS", "PRIM"] as const).map((k) => (
                <button
                  key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                  className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold ${kind === k ? "border-blue-600 bg-blue-50 text-blue-700" : "border-gray-300 text-gray-700 hover:bg-gray-50"}`}
                >
                  {k === "MAAS" ? "Maaş" : "Prim"}
                </button>
              ))}
            </div>
          )}
          <div>
            <label htmlFor="entry-amount" className={label}>Tutar (₺)</label>
            <TRNumberInput id="entry-amount" value={amount} onChange={setAmount} placeholder="0,00" className={input} />
            {advancePart > 0.005 && (
              <p className="mt-1 text-xs text-amber-700">
                {owed > 0.005 ? `${formatCurrency(owed)} borcu kapatır, ` : ""}{formatCurrency(advancePart)} avans olarak görünür.
              </p>
            )}
          </div>
          {mode === "payment" ? (
            <>
              <div>
                <label htmlFor="entry-ptype" className={label}>Ödeme Şekli</label>
                <select id="entry-ptype" value={paymentType} onChange={(e) => setPaymentType(e.target.value)} className={input}>
                  {paymentOptions.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              {paymentType === "Nakit" && kasaOptions.length > 0 && (
                <div>
                  <label className={label}>Kasa</label>
                  <KasaSelect value={kasaId} onChange={setKasaId} kasaOptions={kasaOptions} className={input} />
                </div>
              )}
              <div>
                <label htmlFor="entry-date" className={label}>Ödeme Tarihi</label>
                <input id="entry-date" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className={input} />
              </div>
            </>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="entry-date" className={label}>Hakediş Tarihi</label>
                <input id="entry-date" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} className={input} />
              </div>
              <div>
                <label htmlFor="entry-due" className={label}>Ödeneceği Tarih</label>
                <input id="entry-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={input} />
              </div>
            </div>
          )}
          <div>
            <label htmlFor="entry-desc" className={label}>Açıklama (isteğe bağlı)</label>
            <input
              id="entry-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500}
              placeholder={mode === "payment" ? "Ör. Kasım maaşı, avans" : kind === "MAAS" ? "Ör. Kasım 2026 maaşı" : "Ör. Ekim primi"}
              className={input}
            />
          </div>
        </div>

        <div className="mt-6 flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</button>
          <button type="submit" disabled={saving || value <= 0} className="flex-1 rounded-lg bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300">
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </form>
    </div>
  );
}
