import { describe, it, expect } from "vitest";
import { normalizeHeader, toNumber, chunk, parseNumberCell, parseDateCell, findHeaderRow } from "./excelParsing";

describe("normalizeHeader", () => {
  it("baş/son boşlukları kırpar", () => {
    expect(normalizeHeader("  Tarih  ")).toBe("tarih");
  });

  it("Türkçe küçük harfe çevirir (İ -> i, I -> ı)", () => {
    expect(normalizeHeader("İSTANBUL")).toBe("istanbul");
    expect(normalizeHeader("PLAKA")).toBe("plaka");
  });

  it("iç boşlukları teke indirir", () => {
    expect(normalizeHeader("Üretim   Haftası/Yılı")).toBe("üretim haftası/yılı");
  });

  it("null/undefined için boş metin döner", () => {
    expect(normalizeHeader(null)).toBe("");
    expect(normalizeHeader(undefined)).toBe("");
  });

  it("sayısal bir başlık hücresini metne çevirir", () => {
    expect(normalizeHeader(123)).toBe("123");
  });
});

describe("toNumber", () => {
  it("null/undefined/boş metin için 0 döner", () => {
    expect(toNumber(null)).toBe(0);
    expect(toNumber(undefined)).toBe(0);
    expect(toNumber("")).toBe(0);
  });

  it("geçerli bir sayısal metni sayıya çevirir", () => {
    expect(toNumber("42")).toBe(42);
    expect(toNumber("3.5")).toBe(3.5);
  });

  it("gerçek bir number değerini olduğu gibi döner", () => {
    expect(toNumber(7)).toBe(7);
  });

  it("sayısal olmayan bir metin için 0 döner (NaN'a düşmez)", () => {
    expect(toNumber("abc")).toBe(0);
  });
});

describe("chunk", () => {
  it("diziyi verilen boyutta parçalara böler", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("dizi boyutu parça boyutuna tam bölünüyorsa eşit parçalar üretir", () => {
    expect(chunk([1, 2, 3, 4], 2)).toEqual([[1, 2], [3, 4]]);
  });

  it("boş dizi için boş bir dizi döner", () => {
    expect(chunk([], 10)).toEqual([]);
  });

  it("parça boyutu dizi uzunluğundan büyükse tek bir parça döner", () => {
    expect(chunk([1, 2], 100)).toEqual([[1, 2]]);
  });
});

describe("parseNumberCell (metin olarak girilmiş sayılar)", () => {
  it("Türkçe binlik nokta / ondalık virgül", () => {
    expect(parseNumberCell("3.648")).toBe(3648);
    expect(parseNumberCell("3.040,50")).toBe(3040.5);
    expect(parseNumberCell("1.250.000")).toBe(1250000);
    expect(parseNumberCell("1,5")).toBe(1.5);
  });
  it("İngilizce biçim ve gerçek ondalık nokta", () => {
    expect(parseNumberCell("3,040.50")).toBe(3040.5);
    expect(parseNumberCell("3.5")).toBe(3.5);
    expect(parseNumberCell("0.250")).toBe(0.25);
  });
  it("para birimi, birim ve boşluklar atılır", () => {
    expect(parseNumberCell("3.040,50 TL")).toBe(3040.5);
    expect(parseNumberCell("₺ 1 250")).toBe(1250);
    expect(parseNumberCell("12 adet")).toBe(12);
    expect(parseNumberCell("-15")).toBe(-15);
  });
  it("sayı olmayan metin null", () => {
    expect(parseNumberCell("10/26")).toBeNull();
    expect(parseNumberCell("10-12")).toBeNull();
    expect(parseNumberCell("abc")).toBeNull();
    expect(parseNumberCell("")).toBeNull();
    expect(parseNumberCell(null)).toBeNull();
  });
  it("gerçek sayı olduğu gibi", () => {
    expect(parseNumberCell(3648.5)).toBe(3648.5);
    expect(parseNumberCell(NaN)).toBeNull();
  });
});

describe("parseDateCell", () => {
  it("Excel seri tarihi", () => {
    expect(parseDateCell(46235)).toBe("2026-08-01");
    expect(parseDateCell(46235.75)).toBe("2026-08-01");
  });
  it("Türkçe ve ISO metin tarihleri", () => {
    expect(parseDateCell("12.11.2026")).toBe("2026-11-12");
    expect(parseDateCell("1/2/2026")).toBe("2026-02-01");
    expect(parseDateCell("12-11-2026")).toBe("2026-11-12");
    expect(parseDateCell("12.11.26")).toBe("2026-11-12");
    expect(parseDateCell("12.11.2026 14:30")).toBe("2026-11-12");
    expect(parseDateCell("2026-11-12")).toBe("2026-11-12");
    expect(parseDateCell("2026-11-12T10:00:00Z")).toBe("2026-11-12");
  });
  it("geçersiz tarih null", () => {
    expect(parseDateCell("31.02.2026")).toBeNull();
    expect(parseDateCell("bugün")).toBeNull();
    expect(parseDateCell(0)).toBeNull();
    expect(parseDateCell("")).toBeNull();
  });
});

describe("findHeaderRow", () => {
  const MAP = { "plaka": "plate", "tarih": "date" };
  it("başlık 1. satırdaysa 0", () => {
    expect(findHeaderRow([["Tarih", "Plaka"], [1, "x"]], MAP, ["date", "plate"])).toBe(0);
  });
  it("üstte rapor başlığı/boş satır varsa gerçek başlık satırı", () => {
    expect(findHeaderRow([["SATIŞ RAPORU"], [], [" TARİH ", "PLAKA"], [1, "x"]], MAP, ["date", "plate"])).toBe(2);
  });
  it("bulunamazsa 0 (çağıran hata verir)", () => {
    expect(findHeaderRow([["a"], ["b"]], MAP, ["plate"])).toBe(0);
  });
});
