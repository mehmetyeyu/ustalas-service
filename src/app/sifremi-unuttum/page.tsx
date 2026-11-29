"use client";

import { useState } from "react";
import { useToast } from "@/components/ToastProvider";

// Giriş sayfasındaki "Şifremi veya Firma Kodumu unuttum" — bkz.
// src/app/api/public/forgot-password. Cevap kayıtlı olsun olmasın aynıdır.
export default function ForgotPasswordPage() {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/public/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "İstek gönderilemedi.");
      setSent(true);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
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
          <a href="/admin/login" className="btn btn-primary">Girişe dön</a>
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
        <button type="submit" disabled={loading} className="btn btn-primary">
          {loading ? "Gönderiliyor…" : "Gönder"}
        </button>
        <a href="/admin/login" className="auth-link">Girişe dön</a>
      </form>
    </>
  );
}
