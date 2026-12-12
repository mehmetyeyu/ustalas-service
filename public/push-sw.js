/*
 * Web Push service worker — firmaya bir bildirim (yeni randevu, sabah özeti,
 * ödeme günü, destek cevabı; bkz. src/lib/notifications.ts) gönderildiğinde
 * panel sekmesi kapalı/arka plandayken bile tarayıcı bildirimi gösterir.
 * Offline önbellekleme YOK — sadece push olayını dinleyip bildirim gösteren
 * (ve açık sekmelerin 🔔 rozetini tazeleten) minimal bir worker.
 *
 * Kayıt: src/app/admin/PushNotificationToggle.tsx (navigator.serviceWorker.register).
 * Gönderim: src/lib/push.ts (webpush.sendNotification, sunucu tarafı).
 */
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    /* JSON değilse boş bildirim göster, worker'ı çökertme */
  }
  const title = data.title || "Yeni Randevu";
  const url = data.url || "/admin/appointments";
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, {
        body: data.body || "",
        icon: "/logo.jpg",
        badge: "/logo.jpg",
        data: { url },
      }),
      // Açık panel sekmeleri üst çubuktaki 🔔 rozetini tazelesin (bkz.
      // src/components/v2/NotificationBell.tsx) — panel aralıklı sorgulama
      // yapmadığı için yeni bildirimi buradan öğrenir.
      self.clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then((list) => list.forEach((c) => c.postMessage({ type: "notifications-changed" }))),
    ])
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url ? event.notification.data.url : "/admin/appointments";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      const existing = list.find((c) => c.url.includes(url));
      if (existing) return existing.focus();
      return self.clients.openWindow(url);
    })
  );
});
