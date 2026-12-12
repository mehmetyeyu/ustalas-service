import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { invalidBody, readJson } from "@/lib/apiBody";
import { markNotificationsRead } from "@/lib/notifications";

// Okundu işaretle: { all: true } ("Tümünü okundu işaretle") ya da
// { ids: [1, 2] } (tıklanan bildirim). Yalnızca kendi firmasının ve
// görebildiği türdeki bildirimler işaretlenir.
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!user.tenantId) return NextResponse.json({ success: true });
  // Destek oturumunda Süper Admin, firmanın yöneticisi adına bakıyor —
  // onun okundu durumunu değiştirmesin (salt okunurda middleware zaten reddeder).
  if (user.support) return NextResponse.json({ success: true });

  const body = await readJson(request);
  if (!body) return invalidBody();
  const all = body.all === true;
  const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
  if (!all && ids.length === 0) return invalidBody();
  try {
    await markNotificationsRead(
      { userId: user.userId, tenantId: user.tenantId, role: user.role, permissions: user.permissions },
      { all, ids }
    );
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
