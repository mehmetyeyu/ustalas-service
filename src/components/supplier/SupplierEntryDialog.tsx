"use client";

import { useMemo, useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { TRNumberInput } from "@/components/TRNumberInput";
import { KasaSelect } from "@/components/KasaSelect";
import { useKasalar } from "@/lib/queries";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";

// Tedarikçiye Ödeme ya da Açılış Bakiyesi (bkz. docs/on-muhasebe-tasarim.md §5).
// Ödeme en eski açık faturadan düşer (kullanıcı kararı 2026-12-01); fazlası
// avans olur ve bu açıkça söylenir.

const input = "w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500";
const label = "block text-sm font-medium text-gray-700 mb-1";

export function SupplierEntryDialog({
  mode, supplierId, supplierName, balance, paymentOptions, onClose, onSaved,
}: {
  mode: "payment" | "opening";
  supplierId: number;
  supplierName: string;
  balance: number; // + borcumuz, − avans
  paymentOptions: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const dialog = useDialog(onClose);
  const today = todayIstanbul();
  const [amount, setAmount] = useState(mode === "payment" && balance > 0 ? String(balance) : "");
  const [entryDate, setEntryDate] = useState(today);
  const [direction, setDirection] = useState<1 | -1>(1);
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");
  const [paymentType, setPaymentType] = useState(paymentOptions.includes("Nakit") ? "Nakit" : paymentOptions[0] ?? "");
  const [kasaId, setKasaId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Faz 1 TL — döviz kasaları seçicide görünmez.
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
      const res = await fetch(`/api/suppliers/${supplierId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "payment"
          ? { kind: "ODEME", amount, entry_date: entryDate, description, payment_type: paymentType, kasa_id: kasaId }
          : { kind: "ACILIS", direction, amount, entry_date: entryDate, due_date: direction === 1 ? dueDate : null, description }),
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

  const title = mode === "payment" ? "Ödeme Yap" : "Açılış Bakiyesi";
  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-bold text-gray-800">{title}</h2>
        <p className="mb-4 text-sm text-gray-500">
          {supplierName}
          {balance > 0.005 && ` · Borç ${formatCurrency(balance)}`}
          {balance < -0.005 && ` · Avans ${formatCurrency(-balance)}`}
        </p>
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="space-y-4">
          {mode === "opening" && (
            <>
              <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-800">
                Elevire&apos;yi kullanmaya başladığınız gün bu tedarikçiyle aranızdaki bakiye. Bu tarihten sonra tedarikçinin POS&apos;undan alınan Mail Order tahsilatları da borcunuzdan düşer.
              </p>
              <div className="flex gap-2" role="radiogroup" aria-label="Bakiye yönü">
                {([[1, "Borcum var"], [-1, "Avans verdim"]] as const).map(([d, l]) => (
                  <button
                    key={d} type="button" role="radio" aria-checked={direction === d} onClick={() => setDirection(d)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-sm font-semibold ${direction === d ? "border-blue-600 bg-blue-50 text-blue-700" : "border-gray-300 text-gray-700 hover:bg-gray-50"}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </>
          )}
          <div>
            <label htmlFor="sentry-amount" className={label}>Tutar (₺)</label>
            <TRNumberInput id="sentry-amount" value={amount} onChange={setAmount} placeholder="0,00" className={input} />
            {advancePart > 0.005 && (
              <p className="mt-1 text-xs text-amber-700">
                {owed > 0.005 ? `${formatCurrency(owed)} borcu kapatır, ` : ""}{formatCurrency(advancePart)} avans olarak görünür.
              </p>
            )}
            {mode === "payment" && value > 0 && advancePart <= 0.005 && (
              <p className="mt-1 text-xs text-gray-500">En eski açık faturadan başlayarak düşer.</p>
            )}
          </div>
          {mode === "payment" && (
            <>
              <div>
                <label htmlFor="sentry-ptype" className={label}>Ödeme şekli</label>
                <select id="sentry-ptype" value={paymentType} onChange={(e) => setPaymentType(e.target.value)} className={input}>
                  {paymentOptions.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              </div>
              {paymentType === "Nakit" && kasaOptions.length > 0 && (
                <div>
                  <label className={label}>Kasa</label>
                  <KasaSelect value={kasaId} onChange={setKasaId} kasaOptions={kasaOptions} className={input} />
                </div>
              )}
            </>
          )}
          <div className={mode === "opening" && direction === 1 ? "grid grid-cols-2 gap-3" : ""}>
            <div>
              <label htmlFor="sentry-date" className={label}>{mode === "payment" ? "Ödeme tarihi" : "Bakiye tarihi"}</label>
              <input id="sentry-date" type="date" value={entryDate} max={today} onChange={(e) => setEntryDate(e.target.value)} className={input} />
            </div>
            {mode === "opening" && direction === 1 && (
              <div>
                <label htmlFor="sentry-due" className={label}>Vade (isteğe bağlı)</label>
                <input id="sentry-due" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={input} />
              </div>
            )}
          </div>
          <div>
            <label htmlFor="sentry-desc" className={label}>Açıklama (isteğe bağlı)</label>
            <input id="sentry-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} className={input} />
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
