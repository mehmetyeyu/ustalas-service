"use client";

import { useEffect, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import PasswordInput from "@/app/elevire/PasswordInput";

// Şifre sıfırlama mailindeki link (?token=) — bkz. src/app/api/public/reset-password.
export default function ResetPasswordPage() {
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setToken(new URLSearchParams(window.location.search).get("token") ?? "");
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/public/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Şifre değiştirilemedi.");
      toast.success("Şifreniz değişti, yeni şifrenizle giriş yapabilirsiniz.");
      window.location.href = `/admin/login${data.code ? `?code=${encodeURIComponent(data.code)}` : ""}`;
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
      setLoading(false);
    }
  }

  if (token === "") {
    return (
      <>
        <h1>Link geçersiz</h1>
        <p className="auth-note">Bu sayfaya e-postadaki linkle gelmelisiniz.</p>
        <div className="signup-form">
          <a href="/sifremi-unuttum" className="btn btn-primary">Yeniden iste</a>
        </div>
      </>
    );
  }

  return (
    <>
      <h1>Yeni şifre belirle</h1>
      <p className="sub">Yeni şifrenizi girin. Değişince açık olan tüm oturumlarınız kapanır.</p>
      <form onSubmit={handleSubmit} className="signup-form">
        <label className="field">
          <span>Yeni Şifre</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder="En az 6 karakter" minLength={6} />
        </label>
        <button type="submit" disabled={loading || token === null} className="btn btn-primary">
          {loading ? "Kaydediliyor…" : "Şifreyi kaydet"}
        </button>
      </form>
    </>
  );
}
