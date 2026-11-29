import { describe, expect, it } from "vitest";
import { isValidEmail } from "./validate";

describe("isValidEmail", () => {
  it.each(["ali@firma.com", "mehmet+test@yeyu.co", "a.b_c-d@alt.alan-adi.com.tr"])("geçerli: %s", (e) => {
    expect(isValidEmail(e)).toBe(true);
  });
  it.each(["<script>alert(1)</script>@a.co", "x' OR '1'='1@a.co", "a@b", "a@b.c", "a b@c.co", "a@b.co\nBcc: x@y.co", "a@-b.co", "@b.co"])("geçersiz: %s", (e) => {
    expect(isValidEmail(e)).toBe(false);
  });
});
