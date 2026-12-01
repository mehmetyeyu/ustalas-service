"use client";

import { Fragment, Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useViewGuard, usePermission } from "../../AuthContext";
import { TRNumberInput } from "@/components/TRNumberInput";
import { KasaSelect } from "@/components/KasaSelect";
import { invalidateAfter, useKasalar, useSuppliers } from "@/lib/queries";
import { formatCurrency } from "@/lib/format";
import { todayIstanbul } from "@/lib/quotes";
import { DEFAULT_EXPENSE_CATEGORIES } from "@/lib/expenseCategories";
import { DEFAULT_PURCHASE_EXPENSE_CATEGORY, VAT_RATES, lineAmounts } from "@/lib/purchases";

// Yeni Alış Faturası (bkz. docs/on-muhasebe-tasarim.md §5). Kalemli: ürün
// seçilen satır stoğa girer (alış fiyatı KDV dahil yazılır), ürünsüz satır
// masraf olur. Hızlı: toplam + KDV, tamamı masraf.

const input = "w-full rounded-lg border border-gray-300 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500";
const cell = "w-full rounded-lg border border-gray-300 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";
const label = "mb-1 block text-sm font-medium text-gray-700";

interface ProductHit {
  id: number; code: string; brand: string | null; model_name: string | null; size_desc: string | null; season: string | null;
  location: string | null; supplier: string | null; production_week: number | null; production_year: number | null;
  stock_qty: number; purchase_price: number | null;
}
interface Line {
  uid: number; description: string; product: ProductHit | null;
  quantity: string; unitPrice: string; vatRate: number; category: string;
}

let uidSeq = 1;
const newLine = (): Line => ({ uid: uidSeq++, description: "", product: null, quantity: "1", unitPrice: "", vatRate: 20, category: "" });
const productLabel = (p: ProductHit) =>
  [p.code, [p.brand, p.model_name].filter(Boolean).join(" "), p.size_desc].filter(Boolean).join(" · ");
const batchLabel = (p: ProductHit) =>
  [p.location, p.supplier, p.production_week && p.production_year ? `${p.production_week}/${p.production_year}` : null].filter(Boolean).join(" · ");

function ProductPicker({ line, billSupplier, onPick, onText }: { line: Line; billSupplier: string; onPick: (p: ProductHit | null) => void; onText: (v: string) => void }) {
  const [hits, setHits] = useState<ProductHit[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function change(v: string) {
    onText(v);
    if (line.product) onPick(null);
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 2) { setHits([]); return; }
    timer.current = setTimeout(async () => {
      const r = await fetch(`/api/purchase-bills/products?q=${encodeURIComponent(v.trim())}`, { cache: "no-store" });
      const d = r.ok ? await r.json() : [];
      setHits(Array.isArray(d) ? d : []);
      setOpen(true);
    }, 250);
  }

  return (
    <div className="relative">
      <input
        value={line.description} onChange={(e) => change(e.target.value)} onFocus={() => hits.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)} placeholder="Ürün kodu, ebat ya da hizmet adı" maxLength={200}
        aria-label="Ürün / hizmet" className={cell}
      />
      {line.product ? (
        <>
          <div className="mt-1 text-xs text-green-700">Stoğa eklenecek · stokta {line.product.stock_qty}{batchLabel(line.product) && ` · ${batchLabel(line.product)}`}</div>
          {line.product.supplier && billSupplier.trim() && line.product.supplier.toLocaleLowerCase("tr-TR") !== billSupplier.trim().toLocaleLowerCase("tr-TR") && (
            <div className="mt-0.5 text-xs text-amber-700">Bu parti {line.product.supplier} partisi; stok ona eklenir. Farklıysa doğru partiyi seçin.</div>
          )}
        </>
      ) : line.description.trim() ? (
        <div className="mt-1 text-xs text-gray-500">Stok dışı kalem (masraf)</div>
      ) : null}
      {open && hits.length > 0 && (
        <ul role="listbox" className="absolute z-20 mt-1 max-h-64 w-[min(36rem,90vw)] overflow-y-auto rounded-lg border border-gray-200 bg-white shadow-lg">
          {hits.map((p) => (
            <li key={p.id} role="option" aria-selected={false}>
              <button
                type="button" onMouseDown={(e) => e.preventDefault()}
                onClick={() => { onPick(p); onText(productLabel(p)); setOpen(false); }}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-blue-50"
              >
                <span className="font-medium">{productLabel(p)}</span>
                <span className="block text-xs text-gray-500">Stok {p.stock_qty}{batchLabel(p) && ` · ${batchLabel(p)}`}{p.purchase_price != null && ` · son alış ${formatCurrency(p.purchase_price)}`}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// useSearchParams (karttan gelen ?supplier_id=) Suspense ister.
export default function NewPurchaseBillPage() {
  return <Suspense fallback={null}><NewPurchaseBillForm /></Suspense>;
}

function NewPurchaseBillForm() {
  const allowed = useViewGuard("purchases");
  const canCreate = usePermission("purchases.create");
  const canPay = usePermission("suppliers.manage_balance");
  const canSeeExpenses = usePermission("expenses.view");
  const router = useRouter();
  const sp = useSearchParams();
  const queryClient = useQueryClient();
  const supplierData = useSuppliers().data;
  const suppliers = useMemo(() => supplierData ?? [], [supplierData]);
  const kasalar = useKasalar().data;
  const kasaOptions = useMemo(() => (kasalar ?? []).filter((k) => k.currency === "TRY"), [kasalar]);
  const today = todayIstanbul();

  const [supplierText, setSupplierText] = useState("");
  const [mode, setMode] = useState<"kalemli" | "hizli">("kalemli");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [issueDate, setIssueDate] = useState(today);
  const [dueDate, setDueDate] = useState("");
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<Line[]>([newLine()]);
  const [gross, setGross] = useState("");
  const [quickVatRate, setQuickVatRate] = useState(20);
  const [quickCategory, setQuickCategory] = useState("");
  const [paidNow, setPaidNow] = useState(false);
  const [paymentOptions, setPaymentOptions] = useState<string[]>([]);
  const [paymentType, setPaymentType] = useState("Nakit");
  useEffect(() => {
    if (paymentOptions.length && !paymentOptions.includes(paymentType)) setPaymentType(paymentOptions[0]);
  }, [paymentOptions, paymentType]);
  const [kasaId, setKasaId] = useState<number | null>(null);
  const [categories, setCategories] = useState<string[]>([DEFAULT_PURCHASE_EXPENSE_CATEGORY, ...DEFAULT_EXPENSE_CATEGORIES]);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Karttan "+ Alış Faturası" ile gelindiyse tedarikçi dolu gelir.
  const presetId = Number(sp.get("supplier_id")) || null;
  useEffect(() => {
    if (!presetId || supplierText) return;
    const s = suppliers.find((x) => x.id === presetId);
    if (s) setSupplierText(s.name);
  }, [presetId, suppliers, supplierText]);
  useEffect(() => {
    if (!canSeeExpenses) return;
    fetch("/api/expenses/categories", { cache: "no-store" }).then((r) => (r.ok ? r.json() : [])).then((d: string[]) => {
      if (Array.isArray(d)) setCategories((c) => Array.from(new Set([...c, ...d])));
    }).catch(() => {});
  }, [canSeeExpenses]);
  // Ödeme şekilleri sunucudaki kuralla aynı (Cari ve Mail Order hariç).
  useEffect(() => {
    if (!canPay) return;
    fetch("/api/purchase-bills/options", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      setPaymentOptions(Array.isArray(d?.payment_options) ? d.payment_options : []);
    }).catch(() => {});
  }, [canPay]);

  const matched = suppliers.find((s) => s.name.toLocaleLowerCase("tr-TR") === supplierText.trim().toLocaleLowerCase("tr-TR")) ?? null;

  const totals = useMemo(() => {
    if (mode === "hizli") {
      const g = Number(gross) || 0;
      const vat = Math.round((g * quickVatRate / (100 + quickVatRate)) * 100) / 100;
      return { net: Math.round((g - vat) * 100) / 100, vat, gross: g, byRate: [] as [number, number][] };
    }
    let net = 0; let vat = 0;
    const byRate = new Map<number, number>();
    for (const l of lines) {
      const q = Number(l.quantity) || 0; const u = Number(l.unitPrice) || 0;
      const a = lineAmounts(q, u, l.vatRate);
      net += a.net; vat += a.vat;
      byRate.set(l.vatRate, (byRate.get(l.vatRate) ?? 0) + a.vat);
    }
    net = Math.round(net * 100) / 100; vat = Math.round(vat * 100) / 100;
    return { net, vat, gross: Math.round((net + vat) * 100) / 100, byRate: [...byRate].filter(([, v]) => v > 0) };
  }, [mode, gross, quickVatRate, lines]);

  if (!allowed) return null;
  if (!canCreate) return <p className="p-8 text-center text-v2-fg-muted">Alış faturası girme izniniz yok.</p>;

  const stockLines = lines.filter((l) => l.product);
  const stockQty = stockLines.reduce((t, l) => t + (Number(l.quantity) || 0), 0);
  const expenseLines = lines.filter((l) => !l.product && l.description.trim());
  const update = (uid: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.uid === uid ? { ...l, ...patch } : l)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrors([]);
    const body = {
      ...(matched ? { supplier_id: matched.id } : { supplier_name: supplierText.trim() }),
      mode, invoice_no: invoiceNo, issue_date: issueDate, due_date: dueDate || null, description,
      ...(mode === "kalemli"
        ? { lines: lines.filter((l) => l.description.trim() || l.unitPrice).map((l) => ({
            description: l.description, product_id: l.product?.id ?? null, quantity: l.quantity, unit_price: l.unitPrice,
            vat_rate: l.vatRate, expense_category: l.product ? null : l.category || null,
          })) }
        : { gross_total: gross, vat_total: totals.vat, expense_category: quickCategory || null }),
      ...(paidNow ? { paid_now: { payment_type: paymentType, kasa_id: kasaId } } : {}),
    };
    try {
      const r = await fetch("/api/purchase-bills", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErrors(d.errors ?? [d.error || "Kaydedilemedi."]); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
      await invalidateAfter(queryClient, "purchase");
      router.push(`/admin/alis-faturalari/${d.id}`);
    } catch {
      setErrors(["Bağlantı hatası, tekrar deneyin."]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="max-w-6xl">
      <Link prefetch={false} href="/admin/alis-faturalari" className="text-sm text-blue-700 hover:underline">← Alış Faturaları</Link>
      <header className="mb-5 mt-2 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-v2-fg">Yeni Alış Faturası</h1>
          <p className="mt-0.5 text-sm text-v2-fg-muted">Ürün satırları stoğa girer; stok dışı satırlar masraf olur.</p>
        </div>
        <div role="radiogroup" aria-label="Giriş biçimi" className="flex rounded-xl bg-v2-muted p-1">
          {([["kalemli", "Kalemli"], ["hizli", "Hızlı (toplam + KDV)"]] as const).map(([m, l]) => (
            <button
              key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
              className={`h-9 rounded-lg px-4 text-sm ${mode === m ? "bg-white font-semibold text-v2-fg shadow-sm" : "text-v2-fg-muted"}`}
            >
              {l}
            </button>
          ))}
        </div>
      </header>

      {errors.length > 0 && (
        <ul role="alert" className="mb-4 list-disc rounded-lg bg-red-50 py-2 pl-8 pr-3 text-sm text-red-700">
          {errors.map((m) => <li key={m}>{m}</li>)}
        </ul>
      )}

      <section className="mb-5 grid grid-cols-1 gap-4 rounded-xl border border-v2-line bg-v2-surface p-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <label htmlFor="pb-supplier" className={label}>Tedarikçi *</label>
          <input id="pb-supplier" list="pb-suppliers" value={supplierText} onChange={(e) => setSupplierText(e.target.value)} maxLength={100} className={input} autoComplete="off" />
          <datalist id="pb-suppliers">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          {supplierText.trim() && !matched && <p className="mt-1 text-xs text-amber-700">Yeni tedarikçi olarak eklenecek.</p>}
        </div>
        <div>
          <label htmlFor="pb-no" className={label}>Fatura no</label>
          <input id="pb-no" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={40} className={input} />
        </div>
        <div>
          <label htmlFor="pb-date" className={label}>Fatura tarihi</label>
          <input id="pb-date" type="date" value={issueDate} max={today} onChange={(e) => setIssueDate(e.target.value)} className={input} />
        </div>
        <div>
          <label htmlFor="pb-due" className={label}>Vade</label>
          <input id="pb-due" type="date" value={dueDate} min={issueDate} onChange={(e) => setDueDate(e.target.value)} className={input} />
          <p className="mt-1 text-xs text-gray-500">Boşsa tedarikçinin vade günü uygulanır.</p>
        </div>
        <div>
          <label htmlFor="pb-cur" className={label}>Para birimi</label>
          <select id="pb-cur" disabled className={input}><option>₺ Türk Lirası</option></select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="pb-desc" className={label}>Açıklama</label>
          <input id="pb-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} placeholder="Ör. Aralık kış lastiği sevkiyatı" className={input} />
        </div>
      </section>

      <datalist id="pb-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>

      {mode === "kalemli" ? (
        <section className="mb-5 overflow-hidden rounded-xl border border-v2-line bg-v2-surface">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-v2-surface-2 text-left text-xs uppercase tracking-wide text-v2-fg-muted">
                <tr>
                  <th className="w-[36%] px-3 py-3 font-semibold">Ürün / hizmet</th>
                  <th className="w-[9%] px-3 py-3 font-semibold">Miktar</th>
                  <th className="w-[14%] px-3 py-3 font-semibold">Birim fiyat (KDV hariç)</th>
                  <th className="w-[9%] px-3 py-3 font-semibold">KDV</th>
                  <th className="w-[16%] px-3 py-3 font-semibold">Masraf kategorisi</th>
                  <th className="w-[12%] px-3 py-3 text-right font-semibold">Toplam</th>
                  <th className="w-[4%] px-3 py-3"><span className="sr-only">Sil</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-v2-line align-top">
                {lines.map((l) => {
                  const a = lineAmounts(Number(l.quantity) || 0, Number(l.unitPrice) || 0, l.vatRate);
                  return (
                    <tr key={l.uid}>
                      <td className="px-3 py-2.5">
                        <ProductPicker line={l} billSupplier={supplierText} onPick={(p) => update(l.uid, { product: p })} onText={(v) => update(l.uid, { description: v })} />
                      </td>
                      <td className="px-3 py-2.5"><TRNumberInput value={l.quantity} onChange={(v) => update(l.uid, { quantity: v })} aria-label="Miktar" className={cell} /></td>
                      <td className="px-3 py-2.5"><TRNumberInput value={l.unitPrice} onChange={(v) => update(l.uid, { unitPrice: v })} placeholder="0,00" aria-label="Birim fiyat" className={cell} /></td>
                      <td className="px-3 py-2.5">
                        <select value={l.vatRate} onChange={(e) => update(l.uid, { vatRate: Number(e.target.value) })} aria-label="KDV oranı" className={cell}>
                          {VAT_RATES.map((r) => <option key={r} value={r}>%{r}</option>)}
                        </select>
                      </td>
                      <td className="px-3 py-2.5">
                        {l.product ? (
                          <span className="inline-block rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800">Stoğa ekle</span>
                        ) : (
                          <input list="pb-categories" value={l.category} onChange={(e) => update(l.uid, { category: e.target.value })} placeholder={DEFAULT_PURCHASE_EXPENSE_CATEGORY} maxLength={100} aria-label="Masraf kategorisi" className={cell} />
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums">{formatCurrency(a.net + a.vat)}</td>
                      <td className="px-3 py-2.5 text-right">
                        {lines.length > 1 && (
                          <button type="button" aria-label="Satırı sil" onClick={() => setLines((ls) => ls.filter((x) => x.uid !== l.uid))} className="rounded-md p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-600">
                            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-4 border-t border-v2-line p-4 sm:flex-row sm:justify-between">
            <button type="button" onClick={() => setLines((ls) => [...ls, newLine()])} className="h-10 self-start rounded-lg border border-dashed border-gray-400 px-4 text-sm font-semibold text-blue-700 hover:bg-blue-50">+ Satır ekle</button>
            <dl className="grid min-w-[280px] grid-cols-[1fr_auto] gap-x-6 gap-y-1.5 text-sm">
              <dt className="text-v2-fg-muted">Ara toplam</dt><dd className="text-right tabular-nums">{formatCurrency(totals.net)}</dd>
              {totals.byRate.map(([r, v]) => (<Fragment key={r}><dt className="text-v2-fg-muted">KDV %{r}</dt><dd className="text-right tabular-nums">{formatCurrency(v)}</dd></Fragment>))}
              <dt className="border-t border-v2-line pt-2 text-base font-bold">Genel toplam</dt>
              <dd className="border-t border-v2-line pt-2 text-right text-base font-bold tabular-nums">{formatCurrency(totals.gross)}</dd>
            </dl>
          </div>
        </section>
      ) : (
        <section className="mb-5 grid grid-cols-1 gap-4 rounded-xl border border-v2-line bg-v2-surface p-5 sm:grid-cols-3">
          <div>
            <label htmlFor="pb-gross" className={label}>Toplam tutar (KDV dahil) *</label>
            <TRNumberInput id="pb-gross" value={gross} onChange={setGross} placeholder="0,00" className={input} />
          </div>
          <div>
            <label htmlFor="pb-qvat" className={label}>KDV oranı</label>
            <select id="pb-qvat" value={quickVatRate} onChange={(e) => setQuickVatRate(Number(e.target.value))} className={input}>
              {VAT_RATES.map((r) => <option key={r} value={r}>%{r}</option>)}
            </select>
            <p className="mt-1 text-xs text-gray-500">KDV {formatCurrency(totals.vat)} · net {formatCurrency(totals.net)}</p>
          </div>
          <div>
            <label htmlFor="pb-qcat" className={label}>Masraf kategorisi</label>
            <input id="pb-qcat" list="pb-categories" value={quickCategory} onChange={(e) => setQuickCategory(e.target.value)} placeholder={DEFAULT_PURCHASE_EXPENSE_CATEGORY} maxLength={100} className={input} />
          </div>
        </section>
      )}

      <section className="flex flex-col gap-4 rounded-xl border border-v2-line bg-v2-surface p-5 lg:flex-row lg:items-end lg:justify-between">
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-sm font-medium text-gray-700">Ödeme durumu</legend>
          <div className="flex flex-wrap gap-5 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="pb-paid" checked={!paidNow} onChange={() => setPaidNow(false)} /> Vadeli</label>
            {canPay && <label className="flex items-center gap-2"><input type="radio" name="pb-paid" checked={paidNow} onChange={() => setPaidNow(true)} /> Şimdi ödendi</label>}
          </div>
          {paidNow && (
            <div className="flex flex-wrap gap-3">
              <select value={paymentType} onChange={(e) => setPaymentType(e.target.value)} aria-label="Ödeme şekli" className={`${cell} w-44`}>
                {paymentOptions.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {paymentType === "Nakit" && kasaOptions.length > 0 && (
                <div className="w-48"><KasaSelect value={kasaId} onChange={setKasaId} kasaOptions={kasaOptions} className={cell} /></div>
              )}
            </div>
          )}
        </fieldset>
        <p className="max-w-lg rounded-lg bg-blue-50 px-3 py-2.5 text-sm leading-relaxed text-blue-900">
          Kaydedince tedarikçi carisine <b>{formatCurrency(totals.gross)}</b> borç yazılır
          {mode === "kalemli" && stockQty > 0 && <>, <b>{stockQty} adet</b> ürün stoğa girer (alış fiyatı KDV dahil)</>}
          {mode === "kalemli" && expenseLines.length > 0 && <>, {expenseLines.length} kalem <b>Masraflar</b>&apos;a düşer</>}
          {mode === "hizli" && <>, tutarın tamamı <b>Masraflar</b>&apos;a düşer</>}
          {paidNow && <> ve ödeme kasadan çıkar</>}.
        </p>
        <div className="flex gap-3">
          <Link prefetch={false} href="/admin/alis-faturalari" className="inline-flex h-11 items-center rounded-lg border border-gray-300 px-5 font-medium text-gray-700 hover:bg-gray-50">Vazgeç</Link>
          <button type="submit" disabled={saving || !supplierText.trim() || totals.gross <= 0} className="h-11 rounded-lg bg-blue-600 px-6 font-semibold text-white hover:bg-blue-700 disabled:bg-blue-300">
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        </div>
      </section>
    </form>
  );
}
