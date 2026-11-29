import { describe, expect, it } from "vitest";
import { resetPasswordEmail, welcomeEmail } from "./templates";

describe("e-posta şablonları", () => {
  it("hoş geldin maili Firma Kodunu ve kodlu giriş linkini içerir", () => {
    const m = welcomeEmail({ to: "a@b.co", code: "123456", username: "a@b.co" });
    expect(m.html).toContain("123456");
    expect(m.text).toContain("Firma Kodu: 123456");
    expect(m.text).toContain("/admin/login?code=123456");
  });

  it("sıfırlama linki isteğin adresinden değil sabit adresten üretilir", () => {
    const m = resetPasswordEmail({ to: "a@b.co", accounts: [{ businessName: "X", code: "111111", username: "a@b.co", token: "tok" }] });
    expect(m.text).toContain("https://elevire.yeyu.co/sifre-sifirla?token=tok");
  });

  it("birden çok firma tek mailde, firma adı kaçışlı", () => {
    const m = resetPasswordEmail({
      to: "a@b.co",
      accounts: [
        { businessName: "<b>Kötü</b>", code: "111111", username: "a", token: "t1" },
        { businessName: "Yılmaz Lastik", code: "222222", username: "a", token: "t2" },
      ],
    });
    expect(m.html).toContain("&lt;b&gt;Kötü&lt;/b&gt;");
    expect(m.html).not.toContain("<b>Kötü</b>");
    expect(m.text).toContain("token=t1");
    expect(m.text).toContain("token=t2");
  });
});
