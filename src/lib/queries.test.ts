import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { invalidateAfter, invalidateAfterOrderSave, queryKeys } from "./queries";

// Sipariş sonrası dar tazeleme: yalnızca gerçekten değişebilecek liste bayat
// işaretlenmeli, sunucunun değiştirebileceği hiçbir liste atlanmamalı.
function seeded() {
  const qc = new QueryClient();
  qc.setQueryData(queryKeys.customers, [
    { id: 1, name: "Ahmet Yılmaz", phone: "5551112233" },
    { id: 2, name: "Telefonsuz Müşteri", phone: null },
  ]);
  qc.setQueryData(queryKeys.services, [{ id: 1, name: "Lastik Değişimi", price: 100, tracks_size: false }]);
  qc.setQueryData(queryKeys.suppliers, [{ id: 1, name: "Bayi A" }]);
  qc.setQueryData(queryKeys.productSizes, ["205/55R16"]);
  qc.setQueryData(queryKeys.productBrands, ["Marka"]);
  qc.setQueryData(queryKeys.productStockCodes("Bayi A"), ["KOD1"]);
  qc.setQueryData(queryKeys.orderPaymentTypes, ["Nakit"]);
  qc.setQueryData(queryKeys.supplierBalances, []);
  return qc;
}

const stale = (qc: QueryClient, key: readonly unknown[]) => qc.getQueryState(key)?.isInvalidated ?? false;

describe("invalidateAfterOrderSave", () => {
  it("bilinen adlarla kayıt: dizinler tazelenmez, ödeme şekli ve stok kodu bayat", async () => {
    const qc = seeded();
    await invalidateAfterOrderSave(qc, {
      customer_name: "Ahmet Yılmaz",
      customer_phone: "5559999999", // kayıtlı telefon var → sunucu değiştirmez (COALESCE)
      lines: [{ service_name: "Lastik Değişimi", supplier: "Bayi A" }],
    });
    expect(stale(qc, queryKeys.customers)).toBe(false);
    expect(stale(qc, queryKeys.services)).toBe(false);
    expect(stale(qc, queryKeys.suppliers)).toBe(false);
    expect(stale(qc, queryKeys.supplierBalances)).toBe(false);
    expect(stale(qc, queryKeys.productSizes)).toBe(false);
    expect(stale(qc, queryKeys.productBrands)).toBe(false);
    expect(stale(qc, queryKeys.productStockCodes("Bayi A"))).toBe(true);
    expect(stale(qc, queryKeys.orderPaymentTypes)).toBe(true);
  });

  it("yeni müşteri/hizmet/tedarikçi adı: ilgili liste tazelenir", async () => {
    const qc = seeded();
    await invalidateAfterOrderSave(qc, {
      customer_name: "  Yeni Müşteri  ",
      lines: [{ service_name: "Balans", supplier: "Bayi B" }],
    });
    expect(stale(qc, queryKeys.customers)).toBe(true);
    expect(stale(qc, queryKeys.services)).toBe(true);
    expect(stale(qc, queryKeys.suppliers)).toBe(true);
  });

  it("ad eşleşmesi tam (büyük/küçük harf farkı yeni kayıt demek) — sunucuyla aynı", async () => {
    const qc = seeded();
    await invalidateAfterOrderSave(qc, { customer_name: "ahmet yılmaz", lines: [{ service_name: "lastik değişimi" }] });
    expect(stale(qc, queryKeys.customers)).toBe(true);
    expect(stale(qc, queryKeys.services)).toBe(true);
  });

  it("telefonu boş kayıtlı müşteriye telefon girilirse müşteri listesi tazelenir", async () => {
    const qc = seeded();
    await invalidateAfterOrderSave(qc, { customer_name: "Telefonsuz Müşteri", customer_phone: "5550000000", lines: [] });
    expect(stale(qc, queryKeys.customers)).toBe(true);
  });

  it("telefonu boş müşteri, telefon yine boş: tazelenmez", async () => {
    const qc = seeded();
    await invalidateAfterOrderSave(qc, { customer_name: "Telefonsuz Müşteri", customer_phone: "  ", lines: [{ supplier: null }] });
    expect(stale(qc, queryKeys.customers)).toBe(false);
    expect(stale(qc, queryKeys.suppliers)).toBe(false);
  });

  it("liste önbellekte yoksa hata vermez (tazelenecek ekran yok)", async () => {
    const qc = new QueryClient();
    await expect(invalidateAfterOrderSave(qc, { customer_name: "X", lines: [{ service_name: "Y", supplier: "Z" }] })).resolves.toBeDefined();
  });
});

describe("invalidateAfter — sipariş silme / ödeme şekli", () => {
  it("silme: yalnızca stok kodu ve ödeme şekli", async () => {
    const qc = seeded();
    await invalidateAfter(qc, "orderDelete");
    expect(stale(qc, queryKeys.productStockCodes("Bayi A"))).toBe(true);
    expect(stale(qc, queryKeys.orderPaymentTypes)).toBe(true);
    expect(stale(qc, queryKeys.customers)).toBe(false);
    expect(stale(qc, queryKeys.suppliers)).toBe(false);
    expect(stale(qc, queryKeys.productSizes)).toBe(false);
  });

  it("ödeme şekli: yalnızca ödeme şekli seçenekleri", async () => {
    const qc = seeded();
    await invalidateAfter(qc, "orderPaymentType");
    expect(stale(qc, queryKeys.orderPaymentTypes)).toBe(true);
    expect(stale(qc, queryKeys.productStockCodes("Bayi A"))).toBe(false);
  });

  it("toplu 'order' hâlâ geniş", async () => {
    const qc = seeded();
    await invalidateAfter(qc, "order");
    for (const k of [queryKeys.customers, queryKeys.services, queryKeys.suppliers, queryKeys.productSizes, queryKeys.orderPaymentTypes]) {
      expect(stale(qc, k)).toBe(true);
    }
  });
});
