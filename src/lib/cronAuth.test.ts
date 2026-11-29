import { describe, it, expect } from "vitest";
import { isCronAuthorized } from "./cronAuth";

describe("isCronAuthorized", () => {
  it("doğru Bearer şifresini kabul eder", () => {
    expect(isCronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
  });
  it("yanlış, eksik ya da tanımsız şifreyi reddeder", () => {
    expect(isCronAuthorized("Bearer yanlis", "s3cret")).toBe(false);
    expect(isCronAuthorized("s3cret", "s3cret")).toBe(false);
    expect(isCronAuthorized(null, "s3cret")).toBe(false);
    expect(isCronAuthorized("Bearer ", "")).toBe(false);
    expect(isCronAuthorized("Bearer undefined", undefined)).toBe(false);
  });
});
