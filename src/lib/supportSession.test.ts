import { describe, expect, it } from "vitest";
import { supportBlockReason } from "./supportSession";

describe("supportBlockReason", () => {
  it("okuma her zaman serbest", () => {
    expect(supportBlockReason("/api/orders", "GET", true)).toBeNull();
    expect(supportBlockReason("/api/billing/plans", "GET", false)).toBeNull();
  });
  it("salt okunurda yazma reddedilir; oturumu bitirme ve çıkış serbest", () => {
    expect(supportBlockReason("/api/orders", "POST", true)).toMatch(/salt okunur/);
    expect(supportBlockReason("/api/orders/5", "DELETE", true)).toMatch(/salt okunur/);
    expect(supportBlockReason("/api/auth/support-end", "POST", true)).toBeNull();
    expect(supportBlockReason("/api/auth/logout", "POST", true)).toBeNull();
  });
  it("düzenleme izninde yazma serbest ama şifre/abonelik/bildirim hep kapalı", () => {
    expect(supportBlockReason("/api/orders", "POST", false)).toBeNull();
    expect(supportBlockReason("/api/auth/password", "PATCH", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/billing/checkout", "POST", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/push/subscribe", "POST", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/auth/passwordx", "PATCH", false)).toBeNull();
  });
  it("kalıcı erişim yolları düzenleme izninde de kapalı", () => {
    expect(supportBlockReason("/api/users", "POST", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/users/7", "PATCH", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/users/7", "DELETE", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/einvoice/connection", "PATCH", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/users", "GET", true)).toBeNull();
  });
  it("GET ile yazan e-Fatura bağlantı akışı her metodda kapalı", () => {
    expect(supportBlockReason("/api/einvoice/connect", "GET", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/einvoice/callback", "GET", true)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/einvoice/connection", "GET", true)).toBeNull();
  });
  it("kodlanmış ya da büyük harfli yol kaçamaz", () => {
    expect(supportBlockReason("/api/%75sers", "POST", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/USERS/1", "PATCH", false)).toMatch(/destek oturumunda/);
    expect(supportBlockReason("/api/%E0%A4%A", "POST", false)).toMatch(/destek oturumunda/);
  });
});
