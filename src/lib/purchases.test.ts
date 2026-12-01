import { describe, expect, it } from "vitest";
import {
  PurchaseInputError, addDays, lineAmounts, normalizeInvoiceNo, mailOrderPaymentType, stockUnitCost, supplierPaymentOptions,
  validateBillInput, validateSupplierEntryInput, validateSupplierInput,
} from "./purchases";
import { summarizeFifo, type FifoRow } from "./ledgerFifo";

const TODAY = "2026-12-01";
const OPTS = ["Nakit", "POS", "Havale/EFT"];
const errorsOf = (fn: () => unknown): string[] => {
  try { fn(); } catch (e) { if (e instanceof PurchaseInputError) return e.messages; throw e; }
  throw new Error("hata bekleniyordu");
};

describe("validateSupplierInput", () => {
  it("yalnızca ad zorunlu, boş alanlar null", () => {
    expect(validateSupplierInput({ name: " Anadolu Lastik " })).toMatchObject({ name: "Anadolu Lastik", taxNo: null, iban: null, paymentTermDays: null });
  });
  it("hataları birlikte toplar", () => {
    const m = errorsOf(() => validateSupplierInput({ name: "", tax_no: "123", phone: "12", email: "x", iban: "TR00", payment_term_days: 400 }));
    expect(m).toEqual(expect.arrayContaining([
      "Tedarikçi adı zorunludur.", "VKN / TCKN geçersiz.", "Telefon numarası geçersiz.", "E-posta adresi geçersiz.", "IBAN geçersiz.", "Vade günü 0 ile 365 arasında olmalı.",
    ]));
  });
});

describe("tutarlar", () => {
  it("satır: net = miktar × birim, KDV = net × oran", () => {
    expect(lineAmounts(20, 2250, 20)).toEqual({ net: 45000, vat: 9000 });
    expect(lineAmounts(3, 33.33, 10)).toEqual({ net: 99.99, vat: 10 });
  });
  it("stoğa yazılan birim maliyet KDV dahil", () => {
    expect(stockUnitCost(2250, 20)).toBe(2700);
    expect(stockUnitCost(100, 0)).toBe(100);
  });
  it("vade günü ekleme ay/yıl taşır", () => {
    expect(addDays("2026-12-15", 30)).toBe("2027-01-14");
  });
});

describe("validateBillInput — kalemli", () => {
  const base = { supplier_id: 5, mode: "kalemli", issue_date: "2026-11-28", invoice_no: "ALD1" };
  it("toplamları satırlardan hesaplar; ürünsüz satır masraf kategorisi alır", () => {
    const b = validateBillInput({ ...base, lines: [
      { description: "205/55 R16", product_id: 9, quantity: 20, unit_price: 2250, vat_rate: 20 },
      { description: "Nakliye", quantity: 1, unit_price: 1500, vat_rate: 20 },
    ] }, OPTS, TODAY);
    expect(b).toMatchObject({ netTotal: 46500, vatTotal: 9300, grossTotal: 55800, dueDate: null });
    expect(b.lines[0]).toMatchObject({ productId: 9, expenseCategory: null });
    expect(b.lines[1]).toMatchObject({ productId: null, expenseCategory: "Alış faturası" });
  });
  it("stoğa giren miktar tam sayı; boş satır listesi, gelecek tarih, ters vade reddedilir", () => {
    expect(errorsOf(() => validateBillInput({ ...base, lines: [{ description: "x", product_id: 9, quantity: 1.5, unit_price: 10, vat_rate: 20 }] }, OPTS, TODAY)))
      .toContain("1. satır: stoğa giren miktar tam sayı olmalı.");
    expect(errorsOf(() => validateBillInput({ ...base, lines: [] }, OPTS, TODAY))).toContain("En az bir satır girilmeli.");
    expect(errorsOf(() => validateBillInput({ ...base, issue_date: "2026-12-05", lines: [{ description: "x", quantity: 1, unit_price: 1, vat_rate: 20 }] }, OPTS, TODAY)))
      .toContain("Fatura tarihi bugünden sonra olamaz.");
    expect(errorsOf(() => validateBillInput({ ...base, due_date: "2026-11-01", lines: [{ description: "x", quantity: 1, unit_price: 1, vat_rate: 20 }] }, OPTS, TODAY)))
      .toContain("Vade, fatura tarihinden önce olamaz.");
  });
  it("geçersiz KDV oranı ve sıfır toplam", () => {
    expect(errorsOf(() => validateBillInput({ ...base, lines: [{ description: "x", quantity: 1, unit_price: 10, vat_rate: 18 }] }, OPTS, TODAY)))
      .toContain("1. satır: KDV oranı %20, %10, %1 veya %0 olmalı.");
    expect(errorsOf(() => validateBillInput({ ...base, lines: [{ description: "x", quantity: 1, unit_price: 0, vat_rate: 20 }] }, OPTS, TODAY)))
      .toContain("Fatura toplamı sıfırdan büyük olmalı.");
  });
  it("tedarikçi yoksa ve ödeme şekli geçersizse", () => {
    const m = errorsOf(() => validateBillInput({ mode: "kalemli", lines: [{ description: "x", quantity: 1, unit_price: 1, vat_rate: 0 }], paid_now: { payment_type: "Cari" } }, OPTS, TODAY));
    expect(m).toEqual(expect.arrayContaining(["Tedarikçi seçilmeli.", "Ödeme şekli geçersiz."]));
  });
});

describe("validateBillInput — hızlı", () => {
  it("net = toplam − KDV", () => {
    expect(validateBillInput({ supplier_name: "Shell", mode: "hizli", gross_total: 1200, vat_total: 200 }, OPTS, TODAY))
      .toMatchObject({ supplierId: null, supplierName: "Shell", grossTotal: 1200, vatTotal: 200, netTotal: 1000, expenseCategory: "Alış faturası", lines: [] });
  });
  it("KDV toplamdan büyük olamaz", () => {
    expect(errorsOf(() => validateBillInput({ supplier_id: 1, mode: "hizli", gross_total: 100, vat_total: 150 }, OPTS, TODAY)))
      .toContain("KDV tutarı toplamdan küçük olmalı.");
  });
});

describe("tedarikçi carisi", () => {
  it("ödeme şekilleri: Cari ve Mail Order elle seçilmez", () => {
    expect(supplierPaymentOptions(["Nakit", "POS", "Cari", "Mail Order", "FB Lastik Mail Order", "Havale/EFT"])).toEqual(["Nakit", "POS", "Havale/EFT"]);
    expect(mailOrderPaymentType("FB Lastik")).toBe("FB Lastik Mail Order");
  });
  it("ödeme ve açılış girişi", () => {
    expect(validateSupplierEntryInput({ kind: "ODEME", amount: "500", payment_type: "Nakit" }, OPTS, TODAY))
      .toMatchObject({ kind: "ODEME", direction: -1, amount: 500, entryDate: TODAY, paymentType: "Nakit" });
    expect(validateSupplierEntryInput({ kind: "ACILIS", direction: 1, amount: 54000, entry_date: "2026-01-01", due_date: "2026-01-31" }, OPTS, TODAY))
      .toMatchObject({ direction: 1, dueDate: "2026-01-31", paymentType: null });
    expect(errorsOf(() => validateSupplierEntryInput({ kind: "ODEME", amount: 0, payment_type: "Cari" }, OPTS, TODAY)))
      .toEqual(expect.arrayContaining(["Tutar sıfırdan büyük olmalı.", "Ödeme şekli geçersiz."]));
  });
  it("ödeme en eski faturadan düşer (Namık örneği)", () => {
    const r = (id: number, direction: 1 | -1, amount: number, entry_date: string, due_date: string | null = null): FifoRow => ({ id, direction, amount, entry_date, due_date });
    const s = summarizeFifo([
      r(1, 1, 38400, "2026-10-28", "2026-11-28"),
      r(2, 1, 62000, "2026-11-10", "2026-12-10"),
      r(3, 1, 86000, "2026-11-18", "2026-12-18"),
      r(4, -1, 50000, "2026-12-01"),
    ], TODAY);
    expect(s.balance).toBe(136400);
    expect(s.openItems.map((o) => [o.id, o.remaining])).toEqual([[2, 50400], [3, 86000]]);
    expect(s.overdue).toBe(0);
  });
  it("faturaya bağlı ödeme önce o faturayı kapatır", () => {
    const s = summarizeFifo([
      { id: 1, direction: 1, amount: 10000, entry_date: "2026-11-01", due_date: "2026-11-15" },
      { id: 2, direction: 1, amount: 1200, entry_date: "2026-12-01", due_date: "2026-12-01" },
      { id: 3, direction: -1, amount: 1200, entry_date: "2026-12-01", due_date: null, target_id: 2 },
    ], TODAY);
    expect(s.openItems.map((o) => [o.id, o.remaining])).toEqual([[1, 10000]]);
  });
  it("fatura no boşluksuz büyük harf; stok miktarı üst sınırı", () => {
    expect(normalizeInvoiceNo(" ald 2026 001 ")).toBe("ALD2026001");
    expect(normalizeInvoiceNo("   ")).toBeNull();
    expect(errorsOf(() => validateBillInput({ supplier_id: 1, mode: "kalemli", lines: [{ description: "x", product_id: 2, quantity: 100001, unit_price: 1, vat_rate: 20 }] }, OPTS, TODAY)))
      .toContain("1. satır: stoğa giren miktar en fazla 100.000 olabilir.");
  });
});
