"use client";

import { useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { formatTurkishPhoneInput } from "@/lib/phone";

// Yeni Tedarikçi / Düzenle (bkz. docs/on-muhasebe-tasarim.md §4). Yalnızca ad
// zorunlu; VKN/TCKN ve IBAN girilirse doğrulanır. Sunucu hataları madde madde.

const input = "w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500";
const label = "block text-sm font-medium text-gray-700 mb-1";

export interface SupplierFormValue {
  id?: number;
  name: string;
  tax_no: string | null;
  tax_office: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  iban: string | null;
  contact_name: string | null;
  payment_term_days: number | null;
  note: string | null;
}

export function SupplierFormDialog({ initial, onClose, onSaved }: {
  initial: SupplierFormValue | null;
  onClose: () => void;
  onSaved: (id: number) => void;
}) {
  const dialog = useDialog(onClose);
  const [v, setV] = useState({
    name: initial?.name ?? "", tax_no: initial?.tax_no ?? "", tax_office: initial?.tax_office ?? "",
    phone: initial?.phone ?? "", email: initial?.email ?? "", address: initial?.address ?? "", iban: initial?.iban ?? "",
    contact_name: initial?.contact_name ?? "", payment_term_days: initial?.payment_term_days != null ? String(initial.payment_term_days) : "",
    note: initial?.note ?? "",
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrors([]);
    try {
      const res = await fetch(initial?.id ? `/api/suppliers/${initial.id}` : "/api/suppliers", {
        method: initial?.id ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(v),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setErrors(data.errors ?? [data.error || "Kaydedilemedi."]); return; }
      onSaved(initial?.id ?? data.id);
    } catch {
      setErrors(["Bağlantı hatası, tekrar deneyin."]);
    } finally {
      setSaving(false);
    }
  }

  const title = initial?.id ? "Tedarikçiyi Düzenle" : "Yeni Tedarikçi";
  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={submit} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="mb-4 text-xl font-bold text-gray-800">{title}</h2>
        {errors.length > 0 && (
          <ul role="alert" className="mb-4 list-disc rounded-lg bg-red-50 py-2 pl-8 pr-3 text-sm text-red-700">
            {errors.map((m) => <li key={m}>{m}</li>)}
          </ul>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="sup-name" className={label}>Firma unvanı *</label>
            <input id="sup-name" value={v.name} onChange={set("name")} maxLength={100} className={input} autoFocus />
          </div>
          <div>
            <label htmlFor="sup-tax" className={label}>VKN / TCKN</label>
            <input id="sup-tax" value={v.tax_no} onChange={set("tax_no")} inputMode="numeric" maxLength={11} className={input} />
          </div>
          <div>
            <label htmlFor="sup-office" className={label}>Vergi dairesi</label>
            <input id="sup-office" value={v.tax_office} onChange={set("tax_office")} maxLength={100} className={input} />
          </div>
          <div>
            <label htmlFor="sup-phone" className={label}>Telefon</label>
            <input id="sup-phone" value={v.phone} onChange={(e) => setV({ ...v, phone: formatTurkishPhoneInput(e.target.value) })} inputMode="tel" className={input} />
          </div>
          <div>
            <label htmlFor="sup-email" className={label}>E-posta</label>
            <input id="sup-email" type="email" value={v.email} onChange={set("email")} className={input} />
          </div>
          <div>
            <label htmlFor="sup-contact" className={label}>Yetkili kişi</label>
            <input id="sup-contact" value={v.contact_name} onChange={set("contact_name")} maxLength={100} className={input} />
          </div>
          <div>
            <label htmlFor="sup-term" className={label}>Vade (gün)</label>
            <input id="sup-term" value={v.payment_term_days} onChange={set("payment_term_days")} inputMode="numeric" placeholder="Ör. 30" className={input} />
            <p className="mt-1 text-xs text-gray-500">Yeni faturanın vadesi fatura tarihine bu kadar gün eklenerek önerilir.</p>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="sup-iban" className={label}>IBAN</label>
            <input id="sup-iban" value={v.iban} onChange={set("iban")} placeholder="TR.." className={input} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="sup-address" className={label}>Adres</label>
            <textarea id="sup-address" value={v.address} onChange={set("address")} maxLength={500} rows={2} className={input} />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="sup-note" className={label}>Not</label>
            <textarea id="sup-note" value={v.note} onChange={set("note")} maxLength={2000} rows={2} className={input} />
          </div>
        </div>
        <div className="mt-6 flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-gray-300 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</button>
          <button type="submit" disabled={saving || !v.name.trim()} className="flex-1 rounded-lg bg-blue-600 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300">
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </form>
    </div>
  );
}
