import webpush from "web-push";
import pool from "./db";

// Tarayıcı Web Push gönderimi — bkz. public/push-sw.js (bildirimi gösteren
// service worker) ve src/app/api/push/subscribe/route.ts (abonelik kaydı).
// Firmaya giden bildirimler buradan DEĞİL src/lib/notifications.ts notify()
// üzerinden gönderilir (panel içi 🔔 kaydı + tür bazlı yetki filtresi); bu
// dosya yalnızca düşük seviyeli gönderim ve Süper Admin push'u.
//
// setVapidDetails, boş/geçersiz bir public key ile SENKRON throw ediyor
// (web-push'un kendi validatePublicKey'i) — bu modül IMPORT edilir edilmez
// (yani appointments route'ları yüklenir yüklenmez) çalıştığından, VAPID
// ortam değişkenleri tanımlı değilse (ör. Vercel'e henüz eklenmediyse) bu
// çağrı, push'la hiç ilgisi olmayan randevu oluşturma route'unu bile
// tamamen çökertiyordu (canlıda gerçekten yaşandı). Anahtarlar yoksa hiç
// çağrılmıyor — gönderim zaten bu durumda no-op (isPushConfigured).
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:destek@ornek.com",
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
  } catch (err) {
    console.error("VAPID yapılandırma hatası — push bildirimleri devre dışı:", err);
  }
}

export interface NotifyPayload {
  title: string;
  body: string;
  url?: string;
}

export type PushSubscriptionRow = { id: number; endpoint: string; p256dh: string; auth: string };

export function isPushConfigured(): boolean {
  return !!(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

// Ortak gönderim + süresi dolmuş aboneliği temizleme mantığı (404/410 →
// abonelik silinir) — src/lib/notifications.ts ve notifySuperAdmins kullanır.
// Hiçbir zaman throw etmez, tek tek her aboneliğin hatası diğerlerini etkilemez.
export async function sendToSubscriptions(rows: PushSubscriptionRow[], payload: NotifyPayload): Promise<void> {
  await Promise.allSettled(
    rows.map(async (sub) => {
      try {
        await webpush.sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload)
        );
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await pool.query("DELETE FROM push_subscriptions WHERE id = $1", [sub.id]);
        } else {
          console.error("push gönderim hatası:", err);
        }
      }
    })
  );
}

// Süper admin(ler)e gider — tenant_id'ye göre değil role='super_admin'e göre
// filtreler (süper admin hesabı kendi dahili "Platform" tenant'ına bağlıdır,
// bkz. tenants.is_platform yorumu). Destek Talepleri'nde yeni bir talep
// açıldığında kullanılır.
export async function notifySuperAdmins(payload: NotifyPayload): Promise<void> {
  if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;

  try {
    const result = await pool.query<PushSubscriptionRow>(
      `SELECT ps.id, ps.endpoint, ps.p256dh, ps.auth
       FROM push_subscriptions ps
       JOIN users u ON u.id = ps.user_id
       WHERE u.role = 'super_admin' AND u.is_active = true`
    );
    await sendToSubscriptions(result.rows, payload);
  } catch (err) {
    console.error("notifySuperAdmins hatası:", err);
  }
}
