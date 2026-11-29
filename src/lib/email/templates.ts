import { ELEVIRE_ORIGIN } from "@/lib/site";

// Maildeki linkler sabit adresten üretilir, isteğin Host başlığından DEĞİL —
// aksi halde biri sahte Host ile "şifremi unuttum" isteyip kurbana kendi
// sitesine giden bir sıfırlama linki yollatabilirdi. Yerelde APP_ORIGIN ile
// değiştirilebilir.
export function appOrigin(): string {
  return (process.env.APP_ORIGIN || ELEVIRE_ORIGIN).replace(/\/+$/, "");
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function layout(title: string, body: string): string {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title></head>
<body style="margin:0;background:#f4f4f5;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#18181b">
<div style="max-width:520px;margin:0 auto;padding:32px 20px">
<div style="font-size:20px;font-weight:700;margin-bottom:20px">Elevire</div>
<div style="background:#fff;border-radius:12px;padding:28px;font-size:15px;line-height:23px">${body}</div>
<div style="color:#71717a;font-size:12px;line-height:18px;margin-top:16px">Bu e-posta Elevire hesabınızla ilgili olduğu için gönderildi.</div>
</div></body></html>`;
}

function button(href: string, label: string): string {
  return `<a href="${esc(href)}" style="display:inline-block;background:#18181b;color:#fff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:10px">${esc(label)}</a>`;
}

function accountRows(code: string, username: string): string {
  return `<table style="border-collapse:collapse;margin:16px 0;font-size:15px">
<tr><td style="padding:4px 16px 4px 0;color:#71717a">Firma Kodu</td><td style="padding:4px 0;font-weight:700;font-size:18px;letter-spacing:1px">${esc(code)}</td></tr>
<tr><td style="padding:4px 16px 4px 0;color:#71717a">Kullanıcı Adı</td><td style="padding:4px 0;font-weight:600">${esc(username)}</td></tr>
</table>`;
}

export function welcomeEmail(p: { to: string; code: string; username: string }) {
  const loginUrl = `${appOrigin()}/admin/login?code=${encodeURIComponent(p.code)}`;
  const subject = "Elevire hesabınız hazır — giriş bilgileriniz";
  const html = layout(subject, `
<p style="margin:0 0 12px;font-size:18px;font-weight:700">Hoş geldiniz!</p>
<p style="margin:0">Elevire hesabınız açıldı, 7 günlük ücretsiz deneme süreniz başladı. Tekrar giriş yaparken bu bilgiler gerekecek — bu e-postayı saklayın.</p>
${accountRows(p.code, p.username)}
<p style="margin:0 0 20px">Şifreniz, kayıtta belirlediğiniz şifredir.</p>
${button(loginUrl, "Giriş yap")}`);
  const text = `Hoş geldiniz!\n\nElevire hesabınız açıldı. Tekrar giriş yaparken bu bilgiler gerekecek:\n\nFirma Kodu: ${p.code}\nKullanıcı Adı: ${p.username}\nŞifre: kayıtta belirlediğiniz şifre\n\nGiriş: ${loginUrl}\n`;
  return { to: p.to, subject, html, text };
}

export interface ResetAccount {
  businessName: string;
  code: string;
  username: string;
  token: string;
}

// Aynı e-posta birden çok firmada kayıtlı olabilir — hepsi tek mailde.
export function resetPasswordEmail(p: { to: string; accounts: ResetAccount[] }) {
  const subject = "Elevire şifre sıfırlama";
  const link = (t: string) => `${appOrigin()}/sifre-sifirla?token=${encodeURIComponent(t)}`;
  const blocks = p.accounts.map((a) => `
${p.accounts.length > 1 ? `<p style="margin:20px 0 0;font-weight:700">${esc(a.businessName)}</p>` : ""}
${accountRows(a.code, a.username)}
${button(link(a.token), "Yeni şifre belirle")}`).join(`<hr style="border:0;border-top:1px solid #e4e4e7;margin:24px 0">`);
  const html = layout(subject, `
<p style="margin:0">Şifrenizi sıfırlamak için bir istek aldık. Aşağıdaki düğmeyle yeni şifrenizi belirleyebilirsiniz. Link <b>1 saat</b> geçerlidir ve bir kez kullanılabilir.</p>
${blocks}
<p style="margin:24px 0 0;color:#71717a;font-size:13px">Bu isteği siz yapmadıysanız bu e-postayı yok sayın; şifreniz değişmez.</p>`);
  const text = `Şifrenizi sıfırlamak için bir istek aldık. Link 1 saat geçerlidir.\n\n${p.accounts
    .map((a) => `${p.accounts.length > 1 ? a.businessName + "\n" : ""}Firma Kodu: ${a.code}\nKullanıcı Adı: ${a.username}\nYeni şifre: ${link(a.token)}`)
    .join("\n\n")}\n\nBu isteği siz yapmadıysanız yok sayın.\n`;
  return { to: p.to, subject, html, text };
}
