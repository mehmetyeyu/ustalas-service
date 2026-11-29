import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "./turnstile";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
const keys = () => { vi.stubEnv("TURNSTILE_SECRET_KEY", "s"); vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "k"); };

describe("verifyTurnstile", () => {
  it("secret yoksa kontrol atlanır", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(await verifyTurnstile(undefined, "1.2.3.4")).toBe(true);
  });
  it("site key derlemeye girmediyse secret olsa da atlanır", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "s");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    expect(await verifyTurnstile(undefined, "1.2.3.4")).toBe(true);
  });
  it("secret varken token yoksa ya da metin değilse reddeder", async () => {
    keys();
    expect(await verifyTurnstile("", "1.2.3.4")).toBe(false);
    expect(await verifyTurnstile({ x: 1 }, "1.2.3.4")).toBe(false);
  });
  it("Cloudflare'ın cevabına uyar", async () => {
    keys();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] }))));
    expect(await verifyTurnstile("tok", "1.2.3.4")).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: true }))));
    expect(await verifyTurnstile("tok", "1.2.3.4")).toBe(true);
  });
  it("Cloudflare'a ulaşılamazsa geçirir (fail-open)", async () => {
    keys();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ağ"); }));
    expect(await verifyTurnstile("tok", "1.2.3.4")).toBe(true);
  });
});
