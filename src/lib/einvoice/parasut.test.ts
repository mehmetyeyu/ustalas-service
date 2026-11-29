import { describe, it, expect } from "vitest";
import { toDocument } from "./parasut";

describe("toDocument", () => {
  it("e-Fatura numarasını external_id'den alır (staging 2026-11-29 yanıtı)", () => {
    const d = toDocument({ id: "36411", type: "e_invoices", attributes: { external_id: "AA02026085416508", uuid: "54d34724", response_type: null } }, null);
    expect(d).toMatchObject({ docType: "e_fatura", documentId: "36411", gibInvoiceNo: "AA02026085416508", ettn: "54d34724", cancellableUntil: null });
  });
  it("e-Fatura'da external_id yoksa faturanın numarasına düşer", () => {
    expect(toDocument({ id: "1", type: "e_invoices", attributes: {} }, "AA1")?.gibInvoiceNo).toBe("AA1");
  });
  it("e-Arşiv numarası ve iptal süresi", () => {
    const d = toDocument({ id: "9", type: "e_archives", attributes: { invoice_number: "BB02026000000001", uuid: "u", cancellable_until: "2026-12-06T00:00:00Z" } }, null);
    expect(d).toMatchObject({ docType: "e_arsiv", gibInvoiceNo: "BB02026000000001", cancellableUntil: "2026-12-06T00:00:00Z" });
  });
  it("bilinmeyen belge türü null", () => {
    expect(toDocument({ id: "1", type: "x" }, null)).toBeNull();
  });
});
