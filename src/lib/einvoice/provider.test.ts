import { describe, it, expect } from "vitest";
import { ProviderAuthError, ProviderError, rateLimitHoldSeconds } from "./provider";

describe("rateLimitHoldSeconds", () => {
  it("istek sınırında (429) Paraşüt'ün süresi + 1 sn bekler", () => {
    expect(rateLimitHoldSeconds(new ProviderError("sınır", true, 429, 6))).toBe(7);
    expect(rateLimitHoldSeconds(new ProviderError("sınır", true, 429, 0.5))).toBe(2);
  });
  it("süre yoksa 10 sn, çok uzunsa en çok 60 sn", () => {
    expect(rateLimitHoldSeconds(new ProviderError("sınır", true, 429))).toBe(10);
    expect(rateLimitHoldSeconds(new ProviderError("sınır", true, 429, 3600))).toBe(60);
  });
  it("diğer hatalar HATA'ya düşürür (null)", () => {
    expect(rateLimitHoldSeconds(new ProviderError("Paraşüt'e ulaşılamadı."))).toBeNull();
    expect(rateLimitHoldSeconds(new ProviderError("izin yok", false, 403))).toBeNull();
    expect(rateLimitHoldSeconds(new ProviderAuthError())).toBeNull();
    expect(rateLimitHoldSeconds(new Error("x"))).toBeNull();
  });
});
