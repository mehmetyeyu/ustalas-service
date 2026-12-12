import { describe, it, expect } from "vitest";
import {
  buildAppointmentDigest, canSeeNotificationKind, formatIstanbulTime, formatNotificationAge,
  istanbulDayRangeUtc, isNotificationKind, notificationHref, planNotificationPushes, visibleNotificationKinds,
} from "./notificationKinds";
import { todayIstanbul } from "./quotes";

const admin = { role: "admin", permissions: [] };
const kasiyer = { role: "staff", permissions: ["customers.view", "orders.view"] };
const usta = { role: "staff", permissions: ["appointments.view"] };
const takvimci = { role: "staff", permissions: ["appointments.view", "calendar.view"] };
const bos = { role: "staff", permissions: [] };

describe("bildirim türü görünürlüğü", () => {
  it("yönetici her türü görür", () => {
    expect(visibleNotificationKinds(admin)).toEqual([
      "appointment_new", "appointment_digest", "payment_promise", "supplier_due", "support_reply",
    ]);
  });
  it("personel yalnızca izninin türlerini görür; destek cevabı herkese", () => {
    expect(visibleNotificationKinds(kasiyer)).toEqual(["payment_promise", "support_reply"]);
    expect(visibleNotificationKinds(usta)).toEqual(["appointment_new", "appointment_digest", "support_reply"]);
    expect(visibleNotificationKinds(bos)).toEqual(["support_reply"]);
  });
  it("tedarikçi vadesi yalnızca suppliers.view", () => {
    expect(canSeeNotificationKind(kasiyer, "supplier_due")).toBe(false);
    expect(canSeeNotificationKind({ role: "staff", permissions: ["suppliers.view"] }, "supplier_due")).toBe(true);
  });
  it("süper admin firma bildirimlerini görmez", () => {
    expect(visibleNotificationKinds({ role: "super_admin", permissions: [] })).toEqual([]);
  });
  it("isNotificationKind", () => {
    expect(isNotificationKind("supplier_due")).toBe(true);
    expect(isNotificationKind("toString")).toBe(false);
    expect(isNotificationKind(5)).toBe(false);
  });
});

describe("notificationHref", () => {
  it("açabileceği sayfaya gider, açamıyorsa türün ana sayfasına", () => {
    expect(notificationHref(takvimci, "appointment_digest", "/admin/takvim?gun=2026-12-12")).toBe("/admin/takvim?gun=2026-12-12");
    expect(notificationHref(usta, "appointment_digest", "/admin/takvim?gun=2026-12-12")).toBe("/admin/appointments");
    expect(notificationHref(admin, "payment_promise", "/admin/customers?soz=bugun")).toBe("/admin/customers?soz=bugun");
  });
  it("dış bağlantı ya da boş değer kullanılmaz", () => {
    expect(notificationHref(admin, "support_reply", "//evil.example")).toBe("/admin/destek");
    expect(notificationHref(admin, "support_reply", "https://evil.example")).toBe("/admin/destek");
    expect(notificationHref(admin, "supplier_due", "")).toBe("/admin/suppliers");
  });
});

describe("planNotificationPushes", () => {
  it("yalnızca ilgili firmanın türü görebilen abonelerine, kişiye göre bağlantıyla", () => {
    const plan = planNotificationPushes(
      [
        { tenantId: 1, kind: "payment_promise", title: "p", body: "", url: "/admin/customers?soz=bugun" },
        { tenantId: 1, kind: "supplier_due", title: "s", body: "", url: "/admin/suppliers" },
        { tenantId: 1, kind: "appointment_digest", title: "d", body: "", url: "/admin/takvim?gun=2026-12-12" },
        { tenantId: 2, kind: "supplier_due", title: "s2", body: "", url: "/admin/suppliers" },
      ],
      [
        { tenantId: 1, user: admin, sub: "admin1" },
        { tenantId: 1, user: kasiyer, sub: "kasiyer1" },
        { tenantId: 1, user: usta, sub: "usta1" },
        { tenantId: 2, user: kasiyer, sub: "kasiyer2" },
        { tenantId: 3, user: admin, sub: "admin3" },
      ],
    );
    expect(plan.map((p) => `${p.sub}:${p.payload.title}:${p.payload.url}`)).toEqual([
      "admin1:p:/admin/customers?soz=bugun",
      "kasiyer1:p:/admin/customers?soz=bugun",
      "admin1:s:/admin/suppliers",
      "admin1:d:/admin/takvim?gun=2026-12-12",
      "usta1:d:/admin/appointments",
    ]);
  });
});

describe("İstanbul günü", () => {
  it("gün aralığı UTC+3 sınırlarında", () => {
    const { start, end } = istanbulDayRangeUtc("2026-12-12");
    expect(start.toISOString()).toBe("2026-12-11T21:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-12T21:00:00.000Z");
  });
  it("cron 05:xx UTC'de çalışırken bugün İstanbul günüdür; gece yarısından sonra ertesi gün", () => {
    expect(todayIstanbul(new Date("2026-12-12T05:30:00Z"))).toBe("2026-12-12");
    expect(todayIstanbul(new Date("2026-12-11T21:30:00Z"))).toBe("2026-12-12");
    expect(todayIstanbul(new Date("2026-12-11T20:59:00Z"))).toBe("2026-12-11");
  });
  it("saat İstanbul'a göre", () => {
    expect(formatIstanbulTime(new Date("2026-12-12T06:30:00Z"))).toBe("09:30");
  });
});

describe("buildAppointmentDigest", () => {
  const firstAt = new Date("2026-12-12T06:30:00Z");
  it("birden çok randevu: sayı, ilk saat, müşteri ve plaka", () => {
    const d = buildAppointmentDigest({ day: "2026-12-12", total: 5, pending: 0, firstAt, firstName: "Ahmet Yılmaz", firstPlate: "34ABC123" })!;
    expect(d.title).toBe("Bugün 5 randevu var");
    expect(d.body).toBe("İlki 09:30, Ahmet Yılmaz (34ABC123).");
    expect(d.url).toBe("/admin/takvim?gun=2026-12-12");
  });
  it("onay bekleyenler belirtilir", () => {
    expect(buildAppointmentDigest({ day: "2026-12-12", total: 3, pending: 2, firstAt, firstName: "A", firstPlate: "B" })!.body)
      .toBe("İlki 09:30, A (B). 2 tanesi onay bekliyor.");
    expect(buildAppointmentDigest({ day: "2026-12-12", total: 2, pending: 2, firstAt, firstName: "A", firstPlate: "B" })!.body)
      .toBe("İlki 09:30, A (B). Hepsi onay bekliyor.");
  });
  it("tek randevu; ad/plaka boşsa yalnızca saat", () => {
    expect(buildAppointmentDigest({ day: "2026-12-12", total: 1, pending: 1, firstAt, firstName: "", firstPlate: null })!.body)
      .toBe("Saat 09:30. Onay bekliyor.");
  });
  it("randevu yoksa bildirim yok", () => {
    expect(buildAppointmentDigest({ day: "2026-12-12", total: 0, pending: 0, firstAt, firstName: null, firstPlate: null })).toBeNull();
  });
});

describe("formatNotificationAge", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  it("göreli süre", () => {
    expect(formatNotificationAge("2026-12-12T11:59:30Z", now)).toBe("az önce");
    expect(formatNotificationAge("2026-12-12T11:55:00Z", now)).toBe("5 dk önce");
    expect(formatNotificationAge("2026-12-12T09:00:00Z", now)).toBe("3 sa önce");
    expect(formatNotificationAge("2026-12-11T10:00:00Z", now)).toBe("dün");
    expect(formatNotificationAge("2026-12-08T12:00:00Z", now)).toBe("4 gün önce");
  });
});
