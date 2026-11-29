import { createHash, timingSafeEqual } from "node:crypto";

// Vercel Cron CRON_SECRET'i "Authorization: Bearer <secret>" olarak gönderir;
// bu kontrol olmadan cron uçları herkese açık olurdu. Sabit zamanlı
// karşılaştırma (özetler eşit uzunlukta) — süreden şifre tahmin edilemesin.
export function isCronAuthorized(authorization: string | null, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(authorization ?? ""), digest(`Bearer ${secret}`));
}
