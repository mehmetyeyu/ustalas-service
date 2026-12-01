import { afterEach, describe, expect, it } from "vitest";
import {
  base32Decode, base32Encode, decryptSecret, encryptSecret, generateBackupCodes, generateTotpSecret, hashBackupCode,
  totpAt, verifyTotp,
} from "./totp";

// RFC 6238 Ek B test vektörleri (SHA1, anahtar "12345678901234567890"), 6 haneye kırpılmış.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP", () => {
  it("RFC 6238 test vektörleri", () => {
    expect(totpAt(RFC_SECRET, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(RFC_SECRET, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAt(RFC_SECRET, Math.floor(1234567890 / 30))).toBe("005924");
    expect(totpAt(RFC_SECRET, Math.floor(2000000000 / 30))).toBe("279037");
  });
  it("base32 gidiş-dönüş", () => {
    const b = Buffer.from([0, 1, 2, 250, 255, 7, 9]);
    expect(base32Decode(base32Encode(b)).equals(b)).toBe(true);
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it("±1 adım kabul, aynı kod tekrar kullanılamaz", () => {
    const now = 1234567890 * 1000;
    const step = Math.floor(1234567890 / 30);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step), null, now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 1), null, now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step - 2), null, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, step), step, now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "12345", null, now)).toBeNull();
  });
});

describe("yedek kodlar ve şifreleme", () => {
  const old = process.env.TOTP_ENCRYPTION_KEY;
  afterEach(() => { process.env.TOTP_ENCRYPTION_KEY = old; });
  it("yedek kod biçimi ve hash büyük harf/boşluktan bağımsız", () => {
    const codes = generateBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    expect(codes[0]).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(hashBackupCode(" ABCD-efgh ")).toBe(hashBackupCode("abcdefgh"));
  });
  it("anahtar şifreli saklanır, yanlış anahtarla çözülemez", () => {
    process.env.TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const blob = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(blob).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(blob)).toBe("JBSWY3DPEHPK3PXP");
    process.env.TOTP_ENCRYPTION_KEY = Buffer.alloc(32, 8).toString("base64");
    expect(() => decryptSecret(blob)).toThrow();
  });
});
