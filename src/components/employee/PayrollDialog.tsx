"use client";

import { useEffect, useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { TRNumberInput } from "@/components/TRNumberInput";
import { formatCurrency } from "@/lib/format";
import { todayIstanbul } from "@/lib/quotes";
import { fmtDay } from "./format";

// "Bu Ayın Maaşlarını Ekle" (bkz. docs/calisanlar-tasarim.md §4): sabit maaşı
// olan, o ayda çalışmış herkes listelenir; tutar düzenlenebilir (kıst ay,
// kesinti), işaret kaldırılan eklenmez. O ay eklenmiş olanlar "eklendi".

interface PayrollItem { id: number; name: string; amount: number; added_amount: number | null; entry_date: string; due_date: string }

export function PayrollDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (added: number) => void }) {
  const dialog = useDialog(onClose);
  const [month, setMonth] = useState(todayIstanbul().slice(0, 7));
  const [items, setItems] = useState<PayrollItem[] | null>(null);
  const [label, setLabel] = useState("");
  const [amounts, setAmounts] = useState<Record<number, string>>({});
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setItems(null);
    setError(null);
    fetch(`/api/employees/payroll?month=${month}`, { cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (cancelled) return;
        if (!r.ok) { setError(data.error || "Liste yüklenemedi."); setItems([]); return; }
        const list: PayrollItem[] = data.items;
        setItems(list);
        setLabel(data.label);
        setAmounts(Object.fromEntries(list.map((i) => [i.id, String(i.amount)])));
        setSelected(new Set(list.filter((i) => i.added_amount == null).map((i) => i.id)));
      })
      .catch(() => { if (!cancelled) { setError("Bağlantı hatası."); setItems([]); } });
    return () => { cancelled = true; };
  }, [month]);

  const pending = (items ?? []).filter((i) => i.added_amount == null);
  const chosen = pending.filter((i) => selected.has(i.id));
  const total = chosen.reduce((s, i) => s + (Number(amounts[i.id]) || 0), 0);

  async function submit() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/employees/payroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, items: chosen.map((i) => ({ employeeId: i.id, amount: amounts[i.id] })) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error || "Eklenemedi."); return; }
      onSaved(data.added);
    } catch {
      setError("Bağlantı hatası, tekrar deneyin.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label="Ayın Maaşlarını Ekle" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-bold text-gray-800">Ayın Maaşlarını Ekle</h2>
        <p className="mb-4 text-sm text-gray-500">Sabit maaşı tanımlı çalışanlara seçilen ayın maaşı tahakkuk eder. Tutarları değiştirebilirsiniz.</p>

        <label htmlFor="payroll-month" className="mb-1 block text-sm font-medium text-gray-700">Ay</label>
        <input id="payroll-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="mb-4 w-48 rounded-lg border border-gray-300 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500" />

        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

        <div className="min-h-[80px] flex-1 overflow-y-auto rounded-lg border border-gray-200">
          {items === null ? (
            <p className="px-3 py-6 text-center text-sm text-gray-400">Yükleniyor...</p>
          ) : items.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-gray-400">
              Bu ay için sabit maaşı olan çalışan yok. Çalışanın kaydında &quot;Aylık Sabit Maaş&quot; girin.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {items.map((i) => {
                const added = i.added_amount != null;
                return (
                  <li key={i.id} className="flex items-center gap-3 px-3 py-2.5">
                    <input
                      type="checkbox" aria-label={i.name} disabled={added} checked={added || selected.has(i.id)}
                      onChange={() => setSelected((cur) => { const n = new Set(cur); if (n.has(i.id)) n.delete(i.id); else n.add(i.id); return n; })}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-gray-800">{i.name}</p>
                      <p className="text-xs text-gray-400">Hakediş {fmtDay(i.entry_date)} · Ödeme {fmtDay(i.due_date)}</p>
                    </div>
                    {added ? (
                      <span className="whitespace-nowrap text-xs font-medium text-green-700">Eklendi · {formatCurrency(i.added_amount!)}</span>
                    ) : (
                      <TRNumberInput
                        value={amounts[i.id] ?? ""} onChange={(v) => setAmounts((a) => ({ ...a, [i.id]: v }))}
                        className="w-32 rounded-lg border border-gray-300 px-2 py-1.5 text-right text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="mt-5 flex items-center gap-3">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</button>
          <button
            type="button" onClick={submit} disabled={saving || chosen.length === 0}
            className="flex-1 rounded-lg bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300"
          >
            {saving ? "Ekleniyor..." : chosen.length > 0 ? `${label} · ${chosen.length} maaş · ${formatCurrency(total)}` : "Eklenecek maaş yok"}
          </button>
        </div>
      </div>
    </div>
  );
}
