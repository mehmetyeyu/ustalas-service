import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { UI_PREF_COOKIE } from "@/lib/uiThemeBoot";
import { SUPPORT_RETURN_COOKIE } from "@/lib/supportSession";

export async function POST() {
  // Destek oturumundan çıkışta oturum kaydı da kapanır (anahtar geçersizleşir).
  const user = await getAuthUser();
  if (user?.support) {
    await pool.query("UPDATE support_sessions SET ended_at = NOW() WHERE id = $1 AND ended_at IS NULL", [user.support.sid]).catch(() => {});
  }
  const response = NextResponse.json({ success: true });
  response.cookies.delete("auth_token");
  response.cookies.delete(UI_PREF_COOKIE);
  // Destek oturumundan çıkışta saklanan süper admin oturumu da gider.
  response.cookies.delete(SUPPORT_RETURN_COOKIE);
  return response;
}
