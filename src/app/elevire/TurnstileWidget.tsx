"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";

// Cloudflare Turnstile kutusu (bkz. src/lib/turnstile.ts). Site key yoksa
// (yerel/önizleme) hiçbir şey çizmez ve formlar token'sız çalışır.
export const TURNSTILE_SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";

type Turnstile = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};
declare global {
  interface Window { turnstile?: Turnstile }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  scriptPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { scriptPromise = null; reject(new Error("Turnstile yüklenemedi")); };
    document.head.appendChild(s);
  });
  return scriptPromise;
}

export interface TurnstileHandle { reset: () => void }

// Görünmez mod (appearance: "interaction-only"): Cloudflare doğrulamayı arka
// planda yapar, kutu yalnızca şüpheli ziyarette (tıklama gerektiğinde) görünür.
// Form token gelene kadar düğmede "Doğrulanıyor…" gösterir; doğrulama hiç
// tamamlanamazsa (betik engellendi, Cloudflare hatası) onError ile haber verir.
// Token tek kullanımlık — gönderim başarısız olursa form reset() çağırır.
const TurnstileWidget = forwardRef<TurnstileHandle, { onToken: (token: string) => void; onError?: (failed: boolean) => void }>(function TurnstileWidget({ onToken, onError }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  // Kutu görünür mü (Cloudflare tıklama istedi) — gizliyken formda boşluk kalmasın.
  const [interactive, setInteractive] = useState(false);

  useImperativeHandle(ref, () => ({
    reset: () => {
      onTokenRef.current("");
      onErrorRef.current?.(false);
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    },
  }), []);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    loadScript().then(() => {
      if (cancelled || !box.current || !window.turnstile) return;
      widgetId.current = window.turnstile.render(box.current, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: "dark",
        // Görünür olduğunda formdaki alanlarla aynı genişlik (sabit 300 px yerine).
        size: "flexible",
        appearance: "interaction-only",
        language: "tr",
        callback: (t: string) => { onErrorRef.current?.(false); onTokenRef.current(t); },
        "expired-callback": () => onTokenRef.current(""),
        "error-callback": () => { onTokenRef.current(""); onErrorRef.current?.(true); },
        "before-interactive-callback": () => setInteractive(true),
        "after-interactive-callback": () => setInteractive(false),
      });
    }).catch(() => {
      // Betik yüklenemedi (ör. reklam engelleyici) — form kullanıcıya söyler.
      if (!cancelled) onErrorRef.current?.(true);
    });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, []);

  if (!TURNSTILE_SITE_KEY) return null;
  return <div ref={box} className={interactive ? "turnstile-box" : "turnstile-box is-hidden"} />;
});

export default TurnstileWidget;
