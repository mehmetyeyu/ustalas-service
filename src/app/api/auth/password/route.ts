import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { BCRYPT_COST } from "@/lib/password";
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
    const { currentPassword, newPassword } = reqBody;

    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { error: "Mevcut şifre ve yeni şifre zorunludur." },
        { status: 400 }
      );
    }
    if (String(newPassword).length < 6) {
      return NextResponse.json(
        { error: "Yeni şifre en az 6 karakter olmalıdır." },
        { status: 400 }
      );
    }

    const result = await pool.query(
      "SELECT * FROM users WHERE id = $1 LIMIT 1",
      [authUser.userId]
    );
    const user = result.rows[0];
    if (!user) return NextResponse.json({ error: "Kullanıcı bulunamadı." }, { status: 404 });

    const valid = await bcrypt.compare(currentPassword, user.password_hash);
    if (!valid) {
      return NextResponse.json({ error: "Mevcut şifre hatalı." }, { status: 401 });
    }

    const newHash = await bcrypt.hash(newPassword, BCRYPT_COST);
    await pool.query("UPDATE users SET password_hash = $1 WHERE id = $2", [
      newHash,
      authUser.userId,
    ]);
    await revokeResetTokens(authUser.userId);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
