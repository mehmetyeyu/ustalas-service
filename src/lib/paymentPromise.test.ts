import { describe, it, expect } from "vitest";
import {
  buildPromisePush, buildPromiseWhatsAppText, buildSupplierDuePush, expectedPromiseAmount,
  parsePaymentPromiseInput, promiseStatus, PromiseInputError,
} from "./paymentPromise";
import { todayIstanbul } from "./quotes";

const TODAY = "2026-12-10";
// formatCurrency NBSP kullanır; karşılaştırmada boşluğa çevrilir.
const plain = (s: string) => s.replace(/ /g, " ");

describe("parsePaymentPromiseInput", () => {
  it("tarih zorunlu ve geçerli olmalı", () => {
    expect(() => parsePaymentPromiseInput({}, TODAY)).toThrow(PromiseInputError);
    expect(() => parsePaymentPromiseInput({ date: "2026-02-30" }, TODAY)).toThrow("Geçerli bir tarih");
    expect(() => parsePaymentPromiseInput({ date: "10.12.2026" }, TODAY)).toThrow("Geçerli bir tarih");
  });
  it("bir yıldan ileri tarihi reddeder, geçmiş tarihe izin verir", () => {
    expect(() => parsePaymentPromiseInput({ date: "2028-01-01" }, TODAY)).toThrow("bir yıl");
    expect(parsePaymentPromiseInput({ date: "2026-12-01" }, TODAY).date).toBe("2026-12-01");
  });
  it("tutar opsiyonel, pozitif ve iki haneye yuvarlanır; virgül kabul edilir", () => {
    expect(parsePaymentPromiseInput({ date: TODAY }, TODAY)).toEqual({ date: TODAY, amount: null, note: null });
    expect(parsePaymentPromiseInput({ date: TODAY, amount: "" }, TODAY).amount).toBeNull();
    expect(parsePaymentPromiseInput({ date: TODAY, amount: "1500,555" }, TODAY).amount).toBe(1500.56);
    expect(() => parsePaymentPromiseInput({ date: TODAY, amount: 0 }, TODAY)).toThrow(PromiseInputError);
    expect(() => parsePaymentPromiseInput({ date: TODAY, amount: "abc" }, TODAY)).toThrow(PromiseInputError);
  });
  it("not kırpılır ve 200 karakterle sınırlanır", () => {
    expect(parsePaymentPromiseInput({ date: TODAY, note: "  havale  " }, TODAY).note).toBe("havale");
    expect(parsePaymentPromiseInput({ date: TODAY, note: "   " }, TODAY).note).toBeNull();
    expect(parsePaymentPromiseInput({ date: TODAY, note: "x".repeat(300) }, TODAY).note).toHaveLength(200);
  });
});

describe("promiseStatus", () => {
  it("söz yoksa none", () => {
    expect(promiseStatus(null, 500, TODAY)).toBe("none");
  });
  it("bakiye 0 ya da alacak ise tarih ne olursa olsun yerine gelmiş sayılır", () => {
    expect(promiseStatus(TODAY, 0, TODAY)).toBe("fulfilled");
    expect(promiseStatus("2026-12-01", 0.004, TODAY)).toBe("fulfilled");
    expect(promiseStatus("2026-12-20", -100, TODAY)).toBe("fulfilled");
  });
  it("borç varken bugün / gecikmiş / ileri", () => {
    expect(promiseStatus(TODAY, 100, TODAY)).toBe("today");
    expect(promiseStatus("2026-12-09", 100, TODAY)).toBe("overdue");
    expect(promiseStatus("2026-12-11", 100, TODAY)).toBe("upcoming");
  });
});

describe("todayIstanbul (söz günü İstanbul takvimine göre)", () => {
  it("UTC 21:30 İstanbul'da ertesi gündür", () => {
    expect(todayIstanbul(new Date("2026-12-09T21:30:00Z"))).toBe("2026-12-10");
    expect(todayIstanbul(new Date("2026-12-09T20:59:00Z"))).toBe("2026-12-09");
  });
  it("cron saati (05:00 UTC) aynı İstanbul gününe düşer", () => {
    expect(todayIstanbul(new Date("2026-12-10T05:00:00Z"))).toBe("2026-12-10");
    expect(todayIstanbul(new Date("2026-12-10T05:59:00Z"))).toBe("2026-12-10");
  });
});

describe("expectedPromiseAmount", () => {
  it("tutar yoksa tüm bakiye", () => {
    expect(expectedPromiseAmount(null, 1234.5)).toBe(1234.5);
  });
  it("kısmi ödemeden sonra bakiyeyi aşmaz", () => {
    expect(expectedPromiseAmount(5000, 3000)).toBe(3000);
    expect(expectedPromiseAmount(1000, 3000)).toBe(1000);
  });
  it("bakiye kapandıysa 0", () => {
    expect(expectedPromiseAmount(1000, 0)).toBe(0);
    expect(expectedPromiseAmount(null, -50)).toBe(0);
  });
});

describe("buildPromisePush", () => {
  it("boş listede bildirim yok", () => {
    expect(buildPromisePush([])).toBeNull();
  });
  it("tek müşteri: başlıkta ad, gövdede tutar", () => {
    const p = buildPromisePush([{ customerName: "Ahmet Yılmaz", expected: 2500 }])!;
    expect(p.title).toBe("Bugün ödeme günü: Ahmet Yılmaz");
    expect(plain(p.body)).toBe("₺2.500,00 bekleniyor.");
    expect(p.url).toBe("/admin/customers?soz=bugun");
  });
  it("çok müşteri: toplam ve ilk üç ad", () => {
    const p = buildPromisePush([
      { customerName: "A", expected: 100 }, { customerName: "B", expected: 200 },
      { customerName: "C", expected: 300 }, { customerName: "D", expected: 400 },
    ])!;
    expect(p.title).toBe("Bugün 4 müşterinin ödeme günü");
    expect(plain(p.body)).toContain("Toplam ₺1.000,00");
    expect(p.body).toContain("ve 1 diğer");
    expect(p.body).not.toContain("D ");
  });
});

describe("buildSupplierDuePush", () => {
  it("boş listede bildirim yok", () => {
    expect(buildSupplierDuePush([], 500)).toBeNull();
  });
  it("tek tedarikçi, gecikmiş kalan ayrıca belirtilir", () => {
    const p = buildSupplierDuePush([{ supplierName: "Lassa Bayi", dueToday: 10000 }], 2500)!;
    expect(p.title).toBe("Bugün vadesi gelen ödeme: Lassa Bayi");
    expect(plain(p.body)).toBe("₺10.000,00 ödenecek. Ayrıca vadesi geçmiş ₺2.500,00 var.");
    expect(p.url).toBe("/admin/suppliers");
  });
  it("gecikmiş yoksa ek cümle yok", () => {
    const p = buildSupplierDuePush([{ supplierName: "X", dueToday: 1 }, { supplierName: "Y", dueToday: 2 }], 0)!;
    expect(p.title).toBe("Bugün 2 tedarikçiye ödeme vadesi");
    expect(p.body).not.toContain("Ayrıca");
  });
});

describe("buildPromiseWhatsAppText", () => {
  it("firma adı ve tutarla nazik metin", () => {
    const t = plain(buildPromiseWhatsAppText({ customerName: "Ahmet", companyName: "Yıldız Lastik", amount: 1500, date: TODAY, today: TODAY }));
    expect(t).toContain("Merhaba Ahmet,");
    expect(t).toContain("Bugün için konuştuğumuz ₺1.500,00");
    expect(t.endsWith("Yıldız Lastik")).toBe(true);
  });
  it("başka gün için tarih yazılır; firma adı yoksa imza yok", () => {
    const t = buildPromiseWhatsAppText({ customerName: "Ahmet", companyName: null, amount: 10, date: "2026-12-05", today: TODAY });
    expect(t).toContain("05.12.2026 tarihi için");
    expect(t.endsWith("dileriz.")).toBe(true);
  });
});
