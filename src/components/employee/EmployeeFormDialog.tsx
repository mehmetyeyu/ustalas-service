"use client";

import { useState } from "react";
import { useDialog } from "@/lib/useDialog";
import { TRNumberInput } from "@/components/TRNumberInput";
import { formatTurkishPhoneInput } from "@/lib/phone";
import { formatIban } from "@/lib/employees";

// Yeni çalışan / Düzenle — tek form (bkz. docs/calisanlar-tasarim.md §5.2).
// Sunucunun döndürdüğü tüm hatalar formun üstünde madde madde gösterilir.

export interface EmployeeFormValues {
  id?: number;
  name: string;
  phone: string | null;
  email: string | null;
  tckn: string | null;
  iban: string | null;
  start_date: string | null;
  end_date: string | null;
  monthly_salary: number | null;
  salary_due_day: number;
  user_id: number | null;
  note: string | null;
}

const EMPTY: EmployeeFormValues = {
  name: "", phone: null, email: null, tckn: null, iban: null, start_date: null, end_date: null,
  monthly_salary: null, salary_due_day: 5, user_id: null, note: null,
};

const input = "w-full border border-gray-300 rounded-lg px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500";
const label = "block text-sm font-medium text-gray-700 mb-1";

export function EmployeeFormDialog({
  initial, users, onClose, onSaved,
}: {
  initial: EmployeeFormValues | null;
  users: { id: number; username: string }[];
  onClose: () => void;
  onSaved: (id: number, addAnother: boolean) => void;
}) {
  const dialog = useDialog(onClose);
  const start = initial ?? EMPTY;
  const [name, setName] = useState(start.name);
  const [phone, setPhone] = useState(start.phone ?? "");
  const [email, setEmail] = useState(start.email ?? "");
  const [tckn, setTckn] = useState(start.tckn ?? "");
  const [iban, setIban] = useState(formatIban(start.iban));
  const [startDate, setStartDate] = useState(start.start_date ?? "");
  const [endDate, setEndDate] = useState(start.end_date ?? "");
  const [salary, setSalary] = useState(start.monthly_salary != null ? String(start.monthly_salary) : "");
  const [dueDay, setDueDay] = useState(String(start.salary_due_day));
  const [userId, setUserId] = useState(start.user_id != null ? String(start.user_id) : "");
  const [note, setNote] = useState(start.note ?? "");
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const isEdit = initial?.id != null;

  async function save(addAnother: boolean) {
    setSaving(true);
    setErrors([]);
    try {
      const res = await fetch(isEdit ? `/api/employees/${initial!.id}` : "/api/employees", {
        method: isEdit ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, phone, email, tckn, iban, start_date: startDate, end_date: endDate,
          monthly_salary: salary, salary_due_day: dueDay, user_id: userId || null, note,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrors(Array.isArray(data.errors) ? data.errors : [data.error || "Kaydedilemedi."]);
        return;
      }
      onSaved(isEdit ? initial!.id! : data.id, addAnother);
      if (addAnother) {
        setName(""); setPhone(""); setEmail(""); setTckn(""); setIban(""); setStartDate(""); setEndDate("");
        setSalary(""); setDueDay("5"); setUserId(""); setNote("");
      }
    } catch {
      setErrors(["Bağlantı hatası, tekrar deneyin."]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={isEdit ? "Çalışanı Düzenle" : "Yeni Çalışan"} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <form
        onSubmit={(e) => { e.preventDefault(); save(false); }}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-y-auto rounded-2xl bg-white p-6 shadow-xl"
      >
        <h2 className="mb-4 text-xl font-bold text-gray-800">{isEdit ? "Çalışanı Düzenle" : "Yeni Çalışan"}</h2>

        {errors.length > 0 && (
          <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <p className="font-semibold">Kaydedilemedi, lütfen şunları düzeltin:</p>
            <ul className="mt-1 list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="emp-name" className={label}>Ad Soyad *</label>
            <input id="emp-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={150} autoFocus className={input} />
          </div>
          <div>
            <label htmlFor="emp-phone" className={label}>Telefon</label>
            <input id="emp-phone" type="tel" value={phone} onChange={(e) => setPhone(formatTurkishPhoneInput(e.target.value))} placeholder="0555 123 45 67" className={input} />
          </div>
          <div>
            <label htmlFor="emp-email" className={label}>E-posta</label>
            <input id="emp-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="emp-tckn" className={label}>TC Kimlik No</label>
            <input id="emp-tckn" inputMode="numeric" value={tckn} onChange={(e) => setTckn(e.target.value.replace(/\D/g, "").slice(0, 11))} className={input} />
          </div>
          <div>
            <label htmlFor="emp-iban" className={label}>IBAN</label>
            <input
              id="emp-iban" value={iban} placeholder="TR00 0000 0000 0000 0000 0000 00"
              onChange={(e) => setIban(formatIban(e.target.value.replace(/[^0-9a-zA-Z]/g, "").toUpperCase().slice(0, 34)))}
              className={`${input} font-v2-mono`}
            />
          </div>
          <div>
            <label htmlFor="emp-start" className={label}>İşe Giriş</label>
            <input id="emp-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="emp-end" className={label}>İşten Çıkış</label>
            <input id="emp-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className={input} />
          </div>
          <div>
            <label htmlFor="emp-salary" className={label}>Aylık Sabit Maaş (₺)</label>
            <TRNumberInput id="emp-salary" value={salary} onChange={setSalary} placeholder="Yoksa boş bırakın" className={input} />
            <p className="mt-1 text-xs text-gray-400">&quot;Bu Ayın Maaşlarını Ekle&quot; bu tutarı önerir.</p>
          </div>
          <div>
            <label htmlFor="emp-due" className={label}>Maaş Ödeme Günü</label>
            <input id="emp-due" type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} className={input} />
            <p className="mt-1 text-xs text-gray-400">Maaş bir sonraki ayın bu gününde ödenecek sayılır.</p>
          </div>
          {users.length > 0 && (
            <div className="sm:col-span-2">
              <label htmlFor="emp-user" className={label}>Panel Kullanıcısı (isteğe bağlı)</label>
              <select id="emp-user" value={userId} onChange={(e) => setUserId(e.target.value)} className={input}>
                <option value="">Bağlı değil</option>
                {users.map((u) => <option key={u.id} value={u.id}>{u.username}</option>)}
              </select>
            </div>
          )}
          <div className="sm:col-span-2">
            <label htmlFor="emp-note" className={label}>Not</label>
            <textarea id="emp-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={input} />
          </div>
        </div>

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-5 py-2.5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</button>
          {!isEdit && (
            <button type="button" disabled={saving} onClick={() => save(true)} className="rounded-lg border border-blue-600 px-5 py-2.5 font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50">
              Kaydet ve Yeni Ekle
            </button>
          )}
          <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300">
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </form>
    </div>
  );
}
