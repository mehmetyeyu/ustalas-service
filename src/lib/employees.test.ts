import { describe, expect, it } from "vitest";
import {
  EmployeeInputError, balanceStatus, formatIban, isSalaryExpenseCategory, isValidIban, normalizeIban,
  payrollDates, summarizeLedger, validateEmployeeInput, workedInMonth, type LedgerRow,
} from "./employees";

describe("IBAN", () => {
  it("geçerli TR IBAN'ı kabul eder, boşluk ve küçük harfi düzeltir", () => {
    const iban = normalizeIban("tr33 0006 1005 1978 6457 8413 26");
    expect(iban).toBe("TR330006100519786457841326");
    expect(isValidIban(iban)).toBe(true);
    expect(formatIban(iban)).toBe("TR33 0006 1005 1978 6457 8413 26");
  });
  it("kontrol hanesi yanlışsa ya da TR uzunluğu tutmuyorsa reddeder", () => {
    expect(isValidIban("TR330006100519786457841327")).toBe(false);
    expect(isValidIban("TR33000610051978645784132")).toBe(false);
    expect(isValidIban("12345")).toBe(false);
  });
});

describe("validateEmployeeInput", () => {
  it("yalnızca ad zorunlu; boş alanlar null", () => {
    const e = validateEmployeeInput({ name: "  Ahmet Usta " });
    expect(e).toMatchObject({ name: "Ahmet Usta", phone: null, email: null, tckn: null, iban: null, monthlySalary: null, salaryDueDay: 5 });
  });
  it("tüm hataları birlikte toplar", () => {
    try {
      validateEmployeeInput({ name: "", email: "x", tckn: "12345", iban: "TR00", phone: "12", start_date: "2026-05-01", end_date: "2026-04-01", salary_due_day: 40, monthly_salary: -5 });
      throw new Error("hata bekleniyordu");
    } catch (err) {
      expect(err).toBeInstanceOf(EmployeeInputError);
      const m = (err as EmployeeInputError).messages;
      expect(m).toEqual(expect.arrayContaining([
        "Çalışanın adı soyadı girilmeli.", "E-posta adresi geçersiz.", "TC kimlik no geçersiz.", "IBAN geçersiz.",
        "Telefon numarası geçersiz.", "İşten çıkış tarihi işe girişten önce olamaz.", "Maaş ödeme günü 1 ile 31 arasında olmalı.", "Aylık sabit maaş geçersiz.",
      ]));
    }
  });
  it("geçerli değerleri normalleştirir", () => {
    const e = validateEmployeeInput({ name: "A", phone: "05551234567", tckn: "10000000146", iban: "tr33 0006 1005 1978 6457 8413 26", monthly_salary: "25000.555", salary_due_day: "1" });
    expect(e.phone).toBe("0555 123 45 67");
    expect(e.tckn).toBe("10000000146");
    expect(e.iban).toBe("TR330006100519786457841326");
    expect(e.monthlySalary).toBe(25000.56);
    expect(e.salaryDueDay).toBe(1);
  });
});

const row = (id: number, kind: LedgerRow["kind"], amount: number, entry_date: string, due_date: string | null = null): LedgerRow =>
  ({ id, kind, amount, entry_date, due_date, description: null });

describe("summarizeLedger", () => {
  it("ödeme en eski maaştan düşer; kalan vadeye göre gecikmiş/ödenecek", () => {
    const s = summarizeLedger([
      row(1, "MAAS", 20000, "2026-10-31", "2026-11-05"),
      row(2, "MAAS", 20000, "2026-11-30", "2026-12-05"),
      row(3, "ODEME", 25000, "2026-11-10"),
    ], "2026-11-30");
    expect(s.balance).toBe(15000);
    expect(s.openItems.map((o) => [o.id, o.remaining, o.overdue])).toEqual([[2, 15000, false]]);
    expect(s.overdue).toBe(0);
    expect(s.payable).toBe(15000);
    expect(balanceStatus(s)).toBe("payable");
  });
  it("vadesi geçen kalan gecikmiş sayılır", () => {
    const s = summarizeLedger([row(1, "MAAS", 20000, "2026-10-31", "2026-11-05"), row(2, "ODEME", 5000, "2026-11-06")], "2026-11-30");
    expect(s.overdue).toBe(15000);
    expect(balanceStatus(s)).toBe("overdue");
  });
  it("borçtan önce verilen ödeme avans olarak bekler, sonraki maaşa düşer", () => {
    const before = summarizeLedger([row(1, "ODEME", 3000, "2026-11-10")], "2026-11-30");
    expect(before).toMatchObject({ balance: -3000, advance: 3000, openItems: [] });
    expect(balanceStatus(before)).toBe("advance");
    const after = summarizeLedger([row(1, "ODEME", 3000, "2026-11-10"), row(2, "MAAS", 20000, "2026-11-30", "2026-12-05")], "2026-11-30");
    expect(after).toMatchObject({ balance: 17000, advance: 0 });
    expect(after.openItems[0].remaining).toBe(17000);
  });
  it("fazla ödeme avans kalır", () => {
    const s = summarizeLedger([row(1, "PRIM", 1000, "2026-11-01", "2026-11-01"), row(2, "ODEME", 1500, "2026-11-02")], "2026-11-30");
    expect(s).toMatchObject({ balance: -500, advance: 500, overdue: 0, payable: 0 });
  });
  it("boş defter: bakiye yok", () => {
    expect(balanceStatus(summarizeLedger([], "2026-11-30"))).toBe("none");
  });
});

describe("aylık maaş", () => {
  it("hakediş ayın son günü, vade sonraki ayın ödeme günü", () => {
    expect(payrollDates("2026-11", 5)).toEqual({ monthStart: "2026-11-01", entryDate: "2026-11-30", dueDate: "2026-12-05" });
    expect(payrollDates("2026-12", 5).dueDate).toBe("2027-01-05");
  });
  it("ödeme günü o ayda yoksa ayın son günü", () => {
    expect(payrollDates("2027-01", 31).dueDate).toBe("2027-02-28");
    expect(payrollDates("2028-01", 30).dueDate).toBe("2028-02-29");
  });
  it("o ayda çalışmış mı", () => {
    expect(workedInMonth({ start_date: null, end_date: null }, "2026-11")).toBe(true);
    expect(workedInMonth({ start_date: "2026-12-01", end_date: null }, "2026-11")).toBe(false);
    expect(workedInMonth({ start_date: "2026-11-30", end_date: null }, "2026-11")).toBe(true);
    expect(workedInMonth({ start_date: null, end_date: "2026-10-31" }, "2026-11")).toBe(false);
    expect(workedInMonth({ start_date: null, end_date: "2026-11-01" }, "2026-11")).toBe(true);
  });
});

describe("isSalaryExpenseCategory", () => {
  it.each(["Ali Maaş", "Personal Maaşı", "fb maaş", "Personel Maaşı", "MAAŞ", "Maas"])("maaş: %s", (c) => {
    expect(isSalaryExpenseCategory(c)).toBe(true);
  });
  it.each(["Kira", "SGK Primi", "Elektrik"])("maaş değil: %s", (c) => {
    expect(isSalaryExpenseCategory(c)).toBe(false);
  });
});

import { asObject, parseAmount, parseDbId } from "./employees";

describe("girdi sınırları", () => {
  it("parseDbId: pozitif ve INT'e sığan tam sayı", () => {
    expect(parseDbId("5")).toBe(5);
    expect(parseDbId("2147483647")).toBe(2147483647);
    for (const bad of ["0", "-1", "1.5", "abc", "", "2147483648", "99999999999", "1e3x"]) expect(parseDbId(bad)).toBeNull();
  });
  it("parseAmount: yuvarlamadan sonra 0 < x < 1e10", () => {
    expect(parseAmount("1234.567")).toBe(1234.57);
    expect(parseAmount("0.005")).toBe(0.01);
    for (const bad of ["0.001", "0.004", "0", "-5", "abc", "", null, "Infinity", "9999999999.999", "1e10"]) expect(parseAmount(bad)).toBeNull();
    expect(parseAmount("9999999999.99")).toBe(9999999999.99);
  });
  it("asObject: nesne olmayan gövde boş nesne", () => {
    for (const v of [null, [], 5, "x", undefined]) expect(asObject(v)).toEqual({});
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
  });
  it("null gövde 500 değil doğrulama hatası", () => {
    expect(() => validateEmployeeInput(null)).toThrow(EmployeeInputError);
  });
});
