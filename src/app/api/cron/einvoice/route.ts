import { NextRequest, NextResponse } from "next/server";
import { isCronAuthorized } from "@/lib/cronAuth";
import { runEInvoiceSweep } from "@/lib/einvoice/sweep";

// Günlük e-Fatura bakımı (bağlantı tazeleme + takılı fatura süpürme, bkz.
// src/lib/einvoice/sweep.ts). Vercel Cron CRON_SECRET'i Bearer olarak
// gönderir; o olmadan bu uç herkese açık olurdu.
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  if (!isCronAuthorized(request.headers.get("authorization"))) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  try {
    // Süre sınırından önce bırak — kalanı ertesi gün süpürülür.
    const result = await runEInvoiceSweep(Date.now() + 45_000);
    console.log("e-Fatura günlük bakım", result);
    return NextResponse.json(result);
  } catch (error) {
    console.error("e-Fatura günlük bakım hatası", error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
