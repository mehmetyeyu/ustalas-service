import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { countUnreadNotifications } from "@/lib/notifications";

// Zil rozeti için yalnızca okunmamış sayısı (tek indeksli sorgu, en fazla
// 100 sayar). İstemci bunu ARALIKLI SORGULAMAZ: panel açılışında, sayfa
// geçişinde (bayatsa), pencereye dönüşte ve push geldiğinde çeker.
export async function GET() {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!user.tenantId) return NextResponse.json({ count: 0 });
  try {
    const count = await countUnreadNotifications({ userId: user.userId, tenantId: user.tenantId, role: user.role, permissions: user.permissions });
    return NextResponse.json({ count });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
