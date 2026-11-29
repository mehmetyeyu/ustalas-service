"use client";

import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

// Göster/gizle düğmeli şifre kutusu — /kayit, giriş ve şifre sıfırlama
// (AuthShell teması, stil: styles.ts .password-wrap).
export default function PasswordInput({
  value, onChange, autoComplete, placeholder, minLength,
}: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: "new-password" | "current-password";
  placeholder?: string;
  minLength?: number;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="password-wrap">
      <input type={show ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} minLength={minLength} required />
      <button type="button" className="password-toggle" onClick={() => setShow((v) => !v)} aria-label={show ? "Şifreyi gizle" : "Şifreyi göster"} aria-pressed={show}>
        {show ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </span>
  );
}
