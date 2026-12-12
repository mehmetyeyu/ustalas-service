import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { countUnreadNotifications, listNotifications, NOTIFICATION_LIST_LIMIT } from "@/lib/notifications";

// Panel içi bildirimler (🔔) — son bildirimler + okunmamış sayısı. Yalnızca
// kullanıcının firmasındaki ve izninin gördüğü türler (bkz.
// src/lib/notificationKinds.ts). ?before=<id> ile daha eskiler (sayfalama),
// ?limit= en fazla 100. Yanıt: { items, unread }.
export async function GET(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!user.tenantId) return NextResponse.json({ items: [], unread: 0 });

  const sp = new URL(request.url).searchParams;
  const before = Number(sp.get("before"));
  const limit = Number(sp.get("limit"));
  const reader = { userId: user.userId, tenantId: user.tenantId, role: user.role, permissions: user.permissions };
  try {
    const [items, unread] = await Promise.all([
      listNotifications(reader, {
        before: Number.isSafeInteger(before) && before > 0 ? before : null,
        limit: Number.isSafeInteger(limit) && limit > 0 ? limit : NOTIFICATION_LIST_LIMIT,
      }),
      countUnreadNotifications(reader),
    ]);
    return NextResponse.json({ items, unread });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
