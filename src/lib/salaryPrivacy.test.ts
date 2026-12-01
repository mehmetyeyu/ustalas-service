import { describe, expect, it } from "vitest";
import { MASKED_SALARY_LABEL, canSeeSalaries, maskExpenseRow, maskKasaEntry } from "./salaryPrivacy";

describe("maaş gizliliği", () => {
  it("yalnızca Yönetici maaşları görür", () => {
    expect(canSeeSalaries({ role: "admin" })).toBe(true);
    expect(canSeeSalaries({ role: "staff" })).toBe(false);
  });
  it("maaş kategorisindeki masraf maskelenir, tutar aynı kalır", () => {
    const m = maskExpenseRow({ id: 1, category: "Ali Maaş", description: "Kasım", amount: 35000 });
    expect(m).toEqual({ id: 1, category: MASKED_SALARY_LABEL, description: null, amount: 35000, masked: true });
  });
  it("diğer masraflara dokunulmaz", () => {
    const row = { id: 2, category: "Kira", description: "Kasım", amount: 20000 };
    expect(maskExpenseRow(row)).toBe(row);
  });
  it("kasada personel ödemesi ve maaş masrafı kişisiz, tutar aynı", () => {
    expect(maskKasaEntry({ entry_type: "PERSONEL", related_account: "Ahmet Yılmaz", description: "Avans", amount: 5000 }))
      .toEqual({ entry_type: "PERSONEL", related_account: "Personel", description: "Personel ödemesi", amount: 5000 });
    expect(maskKasaEntry({ entry_type: "MASRAF", related_account: "Ali Maaş", description: "x", amount: 1 }))
      .toMatchObject({ related_account: MASKED_SALARY_LABEL, description: "", amount: 1 });
    const other = { entry_type: "MASRAF", related_account: "Kira", description: "x", amount: 1 };
    expect(maskKasaEntry(other)).toBe(other);
  });
});
