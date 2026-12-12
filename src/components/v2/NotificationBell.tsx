"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  invalidateAfter, refreshNotificationBadge, useNotificationList, useNotificationUnreadCount,
} from "@/lib/queries";
import { formatNotificationAge, type NotificationItem } from "@/lib/notificationKinds";
import { useDialog } from "@/lib/useDialog";

// Üst çubuktaki 🔔 — panel içi bildirimler (bkz. src/lib/notifications.ts).
// Web Push'u açmamış/reddetmiş kullanıcı da randevu, ödeme günü, destek
// cevabı gibi bildirimleri burada görür. Veri kuralları sunucuda (izne göre
// tür süzgeci, okundu durumu, bağlantı çözümü); burada yalnızca çizim.
//
// Tazelik — ARALIKLI SORGULAMA YOK: rozet açılışta, sayfa geçişinde (60 sn'den
// bayatsa), pencereye dönüşte (bayatsa) ve service worker push aldığında
// (public/push-sw.js "notifications-changed" mesajı) çekilir. Liste yalnızca
// zil açıkken.
export function NotificationBell({ enabled }: { enabled: boolean }) {
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panel = useDialog(() => setOpen(false));
  const { data: unread = 0 } = useNotificationUnreadCount(enabled);
  const list = useNotificationList(enabled && open);

  // Sayfa geçişinde rozet (bayatsa) tazelenir, açık zil kapanır.
  const firstPath = useRef(true);
  useEffect(() => {
    setOpen(false);
    if (firstPath.current) { firstPath.current = false; return; }
    if (enabled) void refreshNotificationBadge(queryClient);
  }, [pathname, enabled, queryClient]);

  // Service worker push aldığında açık sekmelere haber verir.
  useEffect(() => {
    if (!enabled || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "notifications-changed") void invalidateAfter(queryClient, "notification");
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [enabled, queryClient]);

  // Dışarı tıklayınca kapanır (Escape: useDialog).
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // Rozeti iyimser düşür; sunucu yanıtından sonra gerçek değerle tazelenir.
  async function markRead(body: { all: true } | { ids: number[] }) {
    try {
      await fetch("/api/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      // Bildirim okundu bilgisi kritik değil — bir sonraki tazelemede düzelir.
    }
    void invalidateAfter(queryClient, "notification");
  }

  function onItemClick(item: NotificationItem) {
    setOpen(false);
    if (!item.read) void markRead({ ids: [item.id] });
  }

  if (!enabled) return null;

  const items = list.data?.items ?? [];
  const hasUnread = items.some((i) => !i.read) || unread > 0;
  const badge = unread > 99 ? "99+" : unread > 9 ? "9+" : String(unread);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={unread > 0 ? `Bildirimler, ${unread} okunmamış` : "Bildirimler"}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Bildirimler"
        className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-v2-line-strong bg-v2-surface text-v2-fg-muted transition-colors hover:text-v2-fg"
      >
        <svg aria-hidden="true" className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-semibold leading-none text-white ring-2 ring-v2-surface">
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panel}
          role="dialog"
          aria-label="Bildirimler"
          // Telefonda ekran genişliğinde (üst çubuğun altında), geniş ekranda
          // zilin altında açılan kutu.
          className="fixed inset-x-2 top-[64px] z-50 flex max-h-[calc(100dvh-80px)] flex-col overflow-hidden rounded-xl border border-v2-line bg-v2-surface text-v2-fg shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[380px] sm:max-h-[min(560px,calc(100dvh-96px))]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-v2-line px-4 py-3">
            <span className="text-sm font-semibold">Bildirimler</span>
            <button
              type="button"
              onClick={() => void markRead({ all: true })}
              disabled={!hasUnread}
              className="text-xs font-medium text-v2-link hover:underline disabled:cursor-default disabled:text-v2-fg-subtle disabled:no-underline"
            >
              Tümünü okundu işaretle
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {list.isPending ? (
              <p className="px-4 py-8 text-center text-sm text-v2-fg-muted">Yükleniyor…</p>
            ) : list.isError ? (
              <p className="px-4 py-8 text-center text-sm text-v2-fg-muted">Bildirimler yüklenemedi.</p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-v2-fg-muted">Henüz bildirim yok.</p>
            ) : (
              <ul className="divide-y divide-v2-line">
                {items.map((item) => (
                  <li key={item.id}>
                    <Link
                      // Bildirim linkleri dinamik detay sayfaları — zil açılınca
                      // 30'a kadar ön yükleme olmasın (Vercel CPU).
                      prefetch={false}
                      href={item.url}
                      onClick={() => onItemClick(item)}
                      className={`flex gap-3 px-4 py-3 transition-colors hover:bg-v2-muted ${item.read ? "" : "bg-v2-primary-soft/40"}`}
                    >
                      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 flex-none rounded-full ${item.read ? "bg-transparent" : "bg-v2-primary"}`} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className={`text-sm ${item.read ? "text-v2-fg-muted" : "font-semibold text-v2-fg"}`}>
                          {item.title}
                          {!item.read && <span className="sr-only"> (okunmamış)</span>}
                        </span>
                        {item.body && <span className="line-clamp-2 text-xs text-v2-fg-muted">{item.body}</span>}
                        <span className="text-[11px] text-v2-fg-subtle">{formatNotificationAge(item.created_at)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="border-t border-v2-line px-4 py-2 text-[11px] text-v2-fg-subtle">Son 30 günün bildirimleri gösterilir.</p>
        </div>
      )}
    </div>
  );
}
