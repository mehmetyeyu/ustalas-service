"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ToastProvider";

// Süper Admin › Güvenlik: iki adımlı doğrulama (bkz. src/lib/totp.ts).
// Kapalıyken sayfanın üstünde dikkat çeker; firmalara "Giriş Yap" ancak açıkken
// çalışır.
interface Status { configured: boolean; enabled: boolean; enabled_at: string | null; backup_remaining: number }

export function MfaCard() {
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [setup, setSetup] = useState<{ qr_svg: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [reloginAfter, setReloginAfter] = useState(false);
  const [manage, setManage] = useState<null | "disable" | "backup">(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/super-admin/mfa", { cache: "no-store" });
    if (r.ok) setStatus(await r.json());
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function call(body: object) {
    setBusy(true);
    try {
      const r = await fetch("/api/super-admin/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { toast.error(d.error || "İşlem başarısız."); return null; }
      return d;
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;
  const input = "w-40 rounded-lg border border-gray-300 px-3 py-2 text-center text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-purple-500";

  if (backupCodes) {
    return (
      <section className="mb-6 rounded-xl border border-green-200 bg-green-50 p-5">
        <h2 className="text-lg font-bold text-green-900">Yedek kodlarınız — şimdi kaydedin</h2>
        <p className="mt-1 text-sm text-green-900">Telefonunuz yanınızda değilken her biri bir kez kullanılabilir. Bu kodlar bir daha gösterilmez; şifre yöneticisine ya da kağıda yazın.</p>
        <div className="mt-3 grid max-w-md grid-cols-2 gap-2 font-mono text-base">
          {backupCodes.map((c) => <span key={c} className="rounded bg-white px-3 py-1.5 text-center">{c}</span>)}
        </div>
        <div className="mt-4 flex gap-3">
          <button type="button" onClick={() => { void navigator.clipboard?.writeText(backupCodes.join("\n")); toast.success("Kopyalandı."); }} className="rounded-lg border border-green-300 bg-white px-4 py-2 text-sm font-semibold text-green-900">Kopyala</button>
          <button
            type="button"
            onClick={async () => {
              if (reloginAfter) { await fetch("/api/auth/logout", { method: "POST" }); window.location.assign("/admin/login"); return; }
              setBackupCodes(null); void load();
            }}
            className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white hover:bg-green-800"
          >
            {reloginAfter ? "Kaydettim, yeniden giriş yap" : "Kaydettim"}
          </button>
        </div>
      </section>
    );
  }

  if (status.enabled) {
    return (
      <section className="mb-6 flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 text-sm">
        <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-800">İki adımlı doğrulama açık</span>
        <span className="text-gray-600">Kalan yedek kod: <b>{status.backup_remaining}</b></span>
        {manage ? (
          <span className="flex items-center gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="Güncel kod" aria-label="Authenticator kodu" inputMode="numeric" className="w-32 rounded-lg border border-gray-300 px-2 py-1.5" />
            <button
              type="button" disabled={busy || code.length !== 6}
              onClick={async () => {
                const d = await call({ action: manage, code });
                if (!d) return;
                setCode(""); setManage(null);
                if (manage === "backup") { setReloginAfter(false); setBackupCodes(d.backup_codes); }
                else { toast.success("İki adımlı doğrulama kapatıldı."); void load(); }
              }}
              className={`rounded-lg px-3 py-1.5 font-semibold text-white disabled:opacity-40 ${manage === "disable" ? "bg-red-600" : "bg-purple-700"}`}
            >
              {manage === "disable" ? "Kapat" : "Yeni kodlar üret"}
            </button>
            <button type="button" onClick={() => { setManage(null); setCode(""); }} className="text-gray-500">Vazgeç</button>
          </span>
        ) : (
          <span className="ml-auto flex gap-3">
            <button type="button" onClick={() => setManage("backup")} className="font-medium text-purple-700 hover:text-purple-900">Yedek kodları yenile</button>
            <button type="button" onClick={() => setManage("disable")} className="font-medium text-red-600 hover:text-red-800">Kapat</button>
          </span>
        )}
      </section>
    );
  }

  return (
    <section className="mb-6 rounded-xl border border-amber-300 bg-amber-50 p-5">
      <h2 className="text-lg font-bold text-amber-900">İki adımlı doğrulama kapalı</h2>
      <p className="mt-1 text-sm text-amber-900">
        Bu hesap bütün firmaların paneline girebildiği için girişte telefonunuzdaki koddan da geçmeli. Açılana kadar firmalara &quot;Giriş Yap&quot; kullanılamaz.
      </p>
      {!status.configured ? (
        <p className="mt-3 text-sm font-semibold text-amber-900">Sunucuda TOTP_ENCRYPTION_KEY tanımlı değil; önce Vercel&apos;e ekleyin.</p>
      ) : !setup ? (
        <button
          type="button" disabled={busy}
          onClick={async () => { const d = await call({ action: "setup" }); if (d) setSetup(d); }}
          className="mt-3 rounded-lg bg-purple-700 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-50"
        >
          Kurulumu başlat
        </button>
      ) : (
        <div className="mt-4 flex flex-wrap items-start gap-6">
          {/* QR, sunucunun qrcode kütüphanesiyle ürettiği SVG (kullanıcı girdisi içermez). */}
          <div className="rounded-lg bg-white p-2" aria-label="Kurulum QR kodu" dangerouslySetInnerHTML={{ __html: setup.qr_svg }} />
          <ol className="max-w-md list-decimal space-y-2 pl-5 text-sm text-amber-950">
            <li>Google Authenticator&apos;da <b>+</b> › <b>QR kodu tara</b> ile soldaki kodu okutun.</li>
            <li>Okutamıyorsanız <b>Kurulum anahtarı gir</b> ile şunu yazın: <span className="select-all font-mono">{setup.secret}</span></li>
            <li>Uygulamada &quot;Elevire&quot; altında görünen 6 haneli kodu girin:
              <span className="mt-2 flex gap-2">
                <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" aria-label="Doğrulama kodu" placeholder="123456" className={input} />
                <button
                  type="button" disabled={busy || code.length !== 6}
                  onClick={async () => {
                    const d = await call({ action: "enable", code });
                    if (!d) return;
                    setCode(""); setSetup(null); setReloginAfter(true); setBackupCodes(d.backup_codes);
                  }}
                  className="rounded-lg bg-purple-700 px-4 py-2 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-40"
                >
                  Doğrula ve aç
                </button>
              </span>
            </li>
            <li>Açılınca bu tarayıcıdaki oturum da kapanır; yeniden girişte kod sorulur.</li>
          </ol>
        </div>
      )}
    </section>
  );
}
