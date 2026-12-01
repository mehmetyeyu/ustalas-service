"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// Süper Admin destek oturumu şeridi (bkz. src/lib/supportSession.ts):
// kapatılamaz, kalan süreyi sayar; süre dolunca ya da "Süper Admin'e dön"
// ile oturum bitirilip süper admin paneline dönülür.
export async function endSupportSession(): Promise<void> {
  let redirect = "/admin/login";
  try {
    const r = await fetch("/api/auth/support-end", { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (typeof d.redirect === "string") redirect = d.redirect;
  } catch {
    // yoksay — giriş ekranına dönülür
  }
  window.location.assign(redirect);
}

export function SupportSessionBanner({ businessName, readOnly, by, expMs }: { businessName: string; readOnly: boolean; by: string; expMs: number }) {
  const [left, setLeft] = useState(() => Math.max(0, expMs - Date.now()));
  const ended = useRef(false);
  const finish = useCallback(() => {
    if (ended.current) return;
    ended.current = true;
    void endSupportSession();
  }, []);
  useEffect(() => {
    const t = setInterval(() => {
      const l = Math.max(0, expMs - Date.now());
      setLeft(l);
      if (l <= 0) finish();
    }, 1000);
    return () => clearInterval(t);
  }, [expMs, finish]);
  const mm = String(Math.floor(left / 60000)).padStart(2, "0");
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  return (
    <div role="status" className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-purple-300 bg-purple-700 px-4 py-2 text-sm text-white">
      <span>
        <b>Destek oturumu:</b> {businessName || "Firma"} olarak görüntülüyorsunuz
        {" · "}{readOnly ? "Salt okunur" : "Düzenleme izinli"}{" · "}{by}
      </span>
      <span className="tabular-nums" aria-label="Kalan süre">{mm}:{ss}</span>
      <button type="button" onClick={finish} className="rounded-md bg-white px-3 py-1 text-xs font-semibold text-purple-800 hover:bg-purple-50">
        Süper Admin&apos;e dön
      </button>
    </div>
  );
}
