import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { revokeResetTokens } from "@/lib/passwordReset";
import { getAuthUser } from "@/lib/auth";
import { invalidBody, readJson } from "@/lib/apiBody";
import { supportForbidden } from "@/lib/supportSession";

export async function PATCH(request: NextRequest) {
  const authUser = await getAuthUser();
  const supportDenied = supportForbidden(authUser);
  if (supportDenied) return supportDenied;
  if (!authUser) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });

  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { username } = reqBody;

    if (!username || !String(username).trim()) {
      return NextResponse.json({ error: "Kullanıcı adı zorunludur." }, { status: 400 });
    }

    await pool.query("UPDATE users SET username = $1 WHERE id = $2", [
      String(username).trim(),
      authUser.userId,
    ]);
    await revokeResetTokens(authUser.userId);

    return NextResponse.json({ success: true });
  } catch (error) {
    const dbError = error as { code?: string };
    if (dbError.code === "23505") {
      return NextResponse.json({ error: "Bu kullanıcı adı zaten kullanılıyor." }, { status: 409 });
    }
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
