"use client";

import { useRef, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { formatTurkishPhoneInput } from "@/lib/phone";
import PasswordInput from "@/app/elevire/PasswordInput";
import TurnstileWidget, { TURNSTILE_SITE_KEY, type TurnstileHandle } from "@/app/elevire/TurnstileWidget";
import MetaPixel, { trackMetaEvent } from "@/app/elevire/MetaPixel";

// Elevire landing'deki "7 gün ücretsiz dene" — kendi kendine kayıt, bkz.
// src/app/api/public/register/route.ts. Görünüm: elevire/AuthShell.tsx.
export default function RegisterPage() {
  const toast = useToast();
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedPrivacyPolicy, setAcceptedPrivacyPolicy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstile = useRef<TurnstileHandle>(null);
  const [turnstileFailed, setTurnstileFailed] = useState(false);
  // Bu e-posta/telefonla zaten hesap var — toast kısa kalıyor, kalıcı kutu + giriş linki.
  const [existingMsg, setExistingMsg] = useState("");
  // Bot doğrulaması arka planda sürüyor (token henüz yok, hata da yok).
  const verifying = !!TURNSTILE_SITE_KEY && !turnstileToken && !turnstileFailed;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!acceptedPrivacyPolicy) {
      toast.error("Devam etmek için Gizlilik Sözleşmesi'ni kabul etmeniz gerekiyor.");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/public/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, phone, password, acceptedPrivacyPolicy, turnstileToken }),
      });
      const data = await res.json();
      if (data.existingAccount) {
        setExistingMsg(data.error);
        turnstile.current?.reset();
        return;
      }
      if (!res.ok) throw new Error(data.error || "Kayıt başarısız.");
      await trackMetaEvent("CompleteRegistration");
      window.location.href = "/admin/orders";
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Hata oluştu.");
      turnstile.current?.reset(); // token tek kullanımlık
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <MetaPixel />
      <h1>Ücretsiz hesap oluştur</h1>
      <p className="sub">Kredi kartı gerekmez, hemen kullanmaya başla.</p>

      {existingMsg && (
        <div className="existing-account" role="alert">
          <p>{existingMsg}</p>
          <p>E-posta birkaç dakika içinde gelmezse spam klasörüne bakın.</p>
          <a href="/admin/login" className="btn btn-primary">Giriş yap</a>
        </div>
      )}

      <form onSubmit={handleSubmit} className="signup-form">
        {/* İşletme Adı ve Ad Soyad kayıtta sorulmaz — form kısa kalsın;
            İşletme Adı panelde istenir (bkz. src/lib/businessName.ts). */}
        <label className="field">
          <span>E-posta</span>
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={50} required />
        </label>
        <label className="field">
          <span>Telefon</span>
          <input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(formatTurkishPhoneInput(e.target.value))} placeholder="0555 123 45 67" required />
        </label>
        <label className="field">
          <span>Şifre</span>
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" placeholder="En az 6 karakter" minLength={6} />
        </label>

        <label className="consent">
          <input type="checkbox" checked={acceptedPrivacyPolicy} onChange={(e) => setAcceptedPrivacyPolicy(e.target.checked)} required />
          <span>
            Kayıt olarak{" "}
            <a href="/elevire/legal/gizlilik" target="_blank" rel="noopener noreferrer">Gizlilik Sözleşmesi</a>
            &apos;ni okudum ve kabul ediyorum.
          </span>
        </label>

        <TurnstileWidget ref={turnstile} onToken={setTurnstileToken} onError={setTurnstileFailed} />
        {turnstileFailed && (
          <p className="turnstile-note" role="alert">Güvenlik doğrulaması tamamlanamadı. Sayfayı yenileyin; reklam engelleyici kullanıyorsanız bu sayfa için kapatın.</p>
        )}

        <button type="submit" disabled={loading || !acceptedPrivacyPolicy || (!!TURNSTILE_SITE_KEY && !turnstileToken)} className="btn btn-primary">
          {loading ? "Hesap oluşturuluyor…" : verifying ? "Doğrulanıyor…" : "Ücretsiz hesabını aç"}
        </button>
      </form>
    </>
  );
}
