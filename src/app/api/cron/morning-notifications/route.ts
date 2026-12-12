import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { todayIstanbul } from "@/lib/quotes";
import { runMorningNotifications } from "@/lib/morningNotifications";

// Sabah bildirimleri: bugünkü randevu özeti, ödeme sözü olan müşteriler ve
// bugün vadesi gelen alış faturaları — panel içi 🔔 + Web Push (bkz.
// src/lib/morningNotifications.ts); 30 günden eski bildirimler de silinir.
// vercel.json'da 05:00 UTC — Hobby'de saat içinde herhangi bir an tetiklenir,
// yani İstanbul'da 08:00–08:59. "Bugün" her zaman İstanbul takvim günü
// (sunucu UTC). Vercel Cron CRON_SECRET'i Bearer olarak gönderir; o olmadan
// bu uç herkese açık olurdu.
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  try {
    const result = await runMorningNotifications(todayIstanbul());
    console.log("sabah bildirimleri", result);
    return NextResponse.json(result);
  } catch (error) {
    console.error("sabah bildirimleri hatası", error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
