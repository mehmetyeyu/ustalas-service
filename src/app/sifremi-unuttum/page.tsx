"use client";

import { useRef, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import TurnstileWidget, { TURNSTILE_SITE_KEY, type TurnstileHandle } from "@/app/elevire/TurnstileWidget";

// Giriş sayfasındaki "Şifremi veya Firma Kodumu unuttum" — bkz.
// src/app/api/public/forgot-password. Cevap kayıtlı olsun olmasın aynıdır.
export default function ForgotPasswordPage() {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstile = useRef<TurnstileHandle>(null);
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  // Bot doğrulaması arka planda sürüyor (token henüz yok, hata da yok).
  const verifying = !!TURNSTILE_SITE_KEY && !turnstileToken && !turnstileFailed;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/public/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, turnstileToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "İstek gönderilemedi.");
      setSent(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
      turnstile.current?.reset();
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <>
        <h1>E-postanızı kontrol edin</h1>
        <p className="auth-note">
          <b>{email}</b> bir Elevire hesabına kayıtlıysa, Firma Kodunuzu ve yeni şifre belirleme linkini içeren bir e-posta gönderdik. Link 1 saat geçerlidir. Gelmediyse spam klasörüne bakın.
        </p>
        <div className="signup-form">
          <a href="/admin/login" className="btn btn-primary">Giriş yap</a>
        </div>
      </>
    );
  }

  return (
    <>
      <h1>Şifremi unuttum</h1>
      <p className="sub">Hesabınızın e-posta adresini girin; Firma Kodunuzu ve şifre sıfırlama linkini gönderelim.</p>
      <form onSubmit={handleSubmit} className="signup-form">
        <label className="field">
          <span>E-posta</span>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <TurnstileWidget ref={turnstile} onToken={setTurnstileToken} onError={setTurnstileFailed} />
        {turnstileFailed && (
          <p className="turnstile-note" role="alert">Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyin; reklam engelleyici kullanıyorsanız bu sayfa için kapatın.</p>
        )}
        <button type="submit" disabled={loading || (!!TURNSTILE_SITE_KEY && !turnstileToken)} className="btn btn-primary">
          {loading ? "Gönderiliyor…" : verifying ? "Doğrulanıyor…" : "Gönder"}
        </button>
        <a href="/admin/login" className="auth-link">Giriş yap</a>
      </form>
    </>
  );
}
