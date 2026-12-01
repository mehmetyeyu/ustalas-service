"use client";

import { useEffect, useState } from "react";
import { getDefaultAdminPath } from "@/lib/permissions";
import { useToast } from "@/components/ToastProvider";
import PasswordInput from "@/app/elevire/PasswordInput";

// Görünüm: elevire/AuthShell.tsx (landing ile aynı tema). Başlık sabit: Firma Kodu yazıldıkça firmanın adını gösteren önizleme
// (eski /api/auth/branding, kimlik doğrulamasız) kaldırıldı — her girişte
// gereksiz bir istek atıyordu ve bir firma kodunun var olup olmadığını
// dışarıya hafifçe ifşa ediyordu. Firma adı girişten sonra panelde görünür.
const LOGIN_TITLE = "Lastik Servis Paneli";

export default function LoginPage() {
  const toast = useToast();
  const [code, setCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  // İki adımlı doğrulama (bkz. src/lib/totp.ts): şifre doğruysa kod istenir.
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaCode, setMfaCode] = useState("");

  // Hoş geldin / şifre sıfırlama mailindeki link Firma Kodunu taşır (?code=).
  useEffect(() => {
    const c = new URLSearchParams(window.location.search).get("code");
    if (c && /^\d{6}$/.test(c)) setCode(c);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, username, password, rememberMe }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Giriş başarısız.");
      if (data.mfa_required) { setMfaStep(true); return; }

      window.location.href = getDefaultAdminPath(data) ?? "/";
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setLoading(false);
    }
  }

  async function handleMfa(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: mfaCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.restart) { setMfaStep(false); setMfaCode(""); setPassword(""); }
        throw new Error(data.error || "Doğrulama başarısız.");
      }
      window.location.href = getDefaultAdminPath(data) ?? "/";
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
    } finally {
      setLoading(false);
    }
  }

  if (mfaStep) {
    return (
      <>
        <h1>Doğrulama kodu</h1>
        <p className="sub">Telefonunuzdaki Authenticator uygulamasında görünen 6 haneli kodu girin.</p>
        <form onSubmit={handleMfa} className="signup-form">
          <label className="field">
            <span>Kod</span>
            <input
              type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
              value={mfaCode} onChange={(e) => setMfaCode(e.target.value.slice(0, 12))}
              placeholder="123456" required
            />
          </label>
          <button type="submit" disabled={loading} className="btn btn-primary">
            {loading ? "Doğrulanıyor…" : "Doğrula"}
          </button>
          <p className="auth-link" style={{ cursor: "default" }}>Telefonunuz yanınızda değilse yedek kodlarınızdan birini (ör. abcd-efgh) yazabilirsiniz.</p>
          <button type="button" className="auth-link" onClick={() => { setMfaStep(false); setMfaCode(""); }}>Geri dön</button>
        </form>
      </>
    );
  }

  return (
    <>
      <h1>Giriş yap</h1>
      <p className="sub">{LOGIN_TITLE}</p>

      <form onSubmit={handleSubmit} className="signup-form">
        <label className="field">
          <span>Firma Kodu</span>
          <input
            type="text"
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="125092"
            maxLength={6}
            required
          />
        </label>
        <label className="field">
          <span>Kullanıcı Adı veya E-posta</span>
          <input type="text" autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="admin" autoCapitalize="none" required />
        </label>
        <label className="field">
          <span>Şifre</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" placeholder="••••••••" />
        </label>
        <label className="consent">
          <input type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} />
          <span>Beni Hatırla</span>
        </label>
        <button type="submit" disabled={loading} className="btn btn-primary">
          {loading ? "Giriş yapılıyor…" : "Giriş yap"}
        </button>
        <a href="/sifremi-unuttum" className="auth-link">Şifremi veya Firma Kodumu unuttum</a>
      </form>
    </>
  );
}
