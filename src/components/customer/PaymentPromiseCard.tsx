"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ToastProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { TRNumberInput } from "@/components/TRNumberInput";
import { PushNotificationToggle } from "@/app/admin/PushNotificationToggle";
import { invalidateAfter, useCompanyInfo } from "@/lib/queries";
import { buildWhatsAppUrl, type CompanyDoc } from "@/lib/quoteDocument";
import { todayIstanbul } from "@/lib/quotes";
import { formatCurrency } from "@/lib/format";
import {
  buildPromiseWhatsAppText, expectedPromiseAmount, formatDayTR, promiseStatus,
  PROMISE_NOTE_MAX, type PaymentPromise,
} from "@/lib/paymentPromise";

// Müşteri Detayı'ndaki "Ödeme Sözü" kartı — müşterinin söz verdiği ödeme
// tarihi (tek aktif söz). Kayıt/silme PUT/DELETE /api/customers/[id]/payment-promise;
// o sabah 🔔 + push bildirimi gider (src/lib/paymentReminders.ts, src/lib/notifications.ts).
// Durum (bugün/gecikmiş/yerine geldi) bakiyeden türetilir, saklanmaz.

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function PaymentPromiseCard({
  customerId, customerName, phone, balance, promise, canManage, onChange,
}: {
  customerId: number;
  customerName: string;
  phone: string | null;
  balance: number;
  promise: PaymentPromise | null;
  canManage: boolean;
  onChange: (next: PaymentPromise | null) => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const company = useCompanyInfo<CompanyDoc>().data ?? null;
  const today = todayIstanbul();
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const status = promiseStatus(promise?.date ?? null, balance, today);
  const expected = promise ? expectedPromiseAmount(promise.amount, balance) : 0;

  function startEdit() {
    setDate(promise?.date ?? "");
    setAmount(promise?.amount != null ? String(promise.amount) : "");
    setNote(promise?.note ?? "");
    setEditing(true);
  }

  async function save() {
    if (!date) { toast.error("Ödeme günü zorunludur."); return; }
    setSaving(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/payment-promise`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, amount: amount === "" ? null : Number(amount), note: note.trim() || null }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Kaydedilemedi.");
      onChange(body.payment_promise);
      invalidateAfter(queryClient, "customer");
      setEditing(false);
      toast.success("Ödeme günü kaydedildi.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  async function clear() {
    if (!(await confirm({ message: "Ödeme günü kaldırılsın mı?", confirmText: "Kaldır", variant: "danger" }))) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/customers/${customerId}/payment-promise`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Kaldırılamadı.");
      onChange(null);
      invalidateAfter(queryClient, "customer");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Hata oluştu.");
    } finally {
      setSaving(false);
    }
  }

  function remindOnWhatsApp() {
    if (!promise) return;
    const text = buildPromiseWhatsAppText({ customerName, companyName: company?.name ?? null, amount: expected, date: promise.date, today });
    window.open(buildWhatsAppUrl(phone, text), "_blank", "noopener");
  }

  const badge = (() => {
    if (!promise) return null;
    switch (status) {
      case "today": return { text: "Bugün", cls: "bg-amber-100 text-amber-800" };
      case "overdue": return { text: `${daysBetween(promise.date, today)} gün gecikti`, cls: "bg-red-100 text-red-700" };
      case "fulfilled": return { text: "Borç kapandı", cls: "bg-green-100 text-green-700" };
      default: return { text: `${daysBetween(today, promise.date)} gün sonra`, cls: "bg-v2-muted text-v2-fg-muted" };
    }
  })();

  const btn = "inline-flex h-10 items-center rounded-lg border border-v2-line bg-v2-surface px-3 text-sm font-semibold text-v2-fg hover:bg-v2-muted disabled:opacity-50";

  return (
    <section aria-labelledby="odeme-sozu" className="mb-6 min-w-0 rounded-xl border border-v2-line bg-v2-surface shadow-sm">
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 id="odeme-sozu" className="text-[15px] font-semibold text-v2-fg">Ödeme Günü</h2>
          {!promise && !editing && (
            <p className="mt-0.5 text-xs text-v2-fg-subtle">
              Müşteri ödeme için bir gün verdiyse girin — o sabah bildirimleri açık kullanıcılara hatırlatma gelir.
            </p>
          )}
          {promise && !editing && (
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-semibold text-v2-fg">{formatDayTR(promise.date)}</span>
              {badge && <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${badge.cls}`}>{badge.text}</span>}
              {status !== "fulfilled" && (
                <span className="text-v2-fg-muted">
                  {formatCurrency(expected)} bekleniyor{promise.amount == null ? " (tüm bakiye)" : ""}
                </span>
              )}
              {promise.note && <span className="w-full text-v2-fg-muted [overflow-wrap:anywhere]">Not: {promise.note}</span>}
              {status === "fulfilled" && (
                <span className="w-full text-xs text-v2-fg-subtle">Bakiye kapandığı için hatırlatma gönderilmez; ödeme günü gelince kendiliğinden kaldırılır.</span>
              )}
            </div>
          )}
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2 self-start">
            {promise && status !== "fulfilled" && (
              <button type="button" onClick={remindOnWhatsApp} className={btn} title={phone ? undefined : "Müşterinin telefonu kayıtlı değil — WhatsApp'ta kişiyi siz seçersiniz."}>
                WhatsApp ile hatırlat
              </button>
            )}
            {canManage && (
              <button type="button" onClick={startEdit} className={btn}>{promise ? "Düzenle" : "+ Ödeme Günü"}</button>
            )}
            {canManage && promise && (
              <button type="button" onClick={clear} disabled={saving} className={`${btn} text-red-600`}>Kaldır</button>
            )}
          </div>
        )}
      </div>

      {editing && (
        <div className="grid gap-3 border-t border-v2-line px-5 py-4 sm:grid-cols-[160px_180px_1fr]">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-v2-fg">Tarih</span>
            <input
              type="date"
              value={date}
              min={today}
              onChange={(e) => setDate(e.target.value)}
              className="h-10 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg"
              required
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-v2-fg">Tutar <span className="font-normal text-v2-fg-subtle">(opsiyonel)</span></span>
            <TRNumberInput
              value={amount}
              onChange={setAmount}
              placeholder="Tüm bakiye"
              className="h-10 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium text-v2-fg">Not <span className="font-normal text-v2-fg-subtle">(opsiyonel)</span></span>
            <input
              type="text"
              value={note}
              maxLength={PROMISE_NOTE_MAX}
              onChange={(e) => setNote(e.target.value)}
              placeholder="ör. Maaş yatınca havale edecek"
              className="h-10 rounded-lg border border-v2-line bg-v2-surface px-3 text-sm text-v2-fg"
            />
          </label>
          <div className="flex gap-2 sm:col-span-3">
            <button type="button" onClick={() => setEditing(false)} className={btn}>İptal</button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex h-10 items-center rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300"
            >
              {saving ? "Kaydediliyor..." : "Kaydet"}
            </button>
          </div>
        </div>
      )}

      <div className="border-t border-v2-line px-5 py-3">
        <PushNotificationToggle
          title="Ödeme hatırlatmaları"
          description="Ödeme günü sabahı bu tarayıcıya bildirim gelsin (sadece bu cihaz için; kapalıyken de üst çubuktaki zilde görünür). Aynı ayar randevu ve destek bildirimlerini de açar."
        />
      </div>
    </section>
  );
}
