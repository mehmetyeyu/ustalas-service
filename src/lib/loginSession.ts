import { NextResponse } from "next/server";
import pool from "@/lib/db";
import { UI_PREF_COOKIE, uiPrefCookieOptions, uiPrefCookieValue } from "@/lib/uiThemeBoot";
import { resolveBetaVersion, resolveUiVersion } from "@/lib/uiVersion";
import { signToken, REMEMBER_ME_EXPIRES_IN, REMEMBER_ME_MAX_AGE_SECONDS } from "@/lib/auth";

export interface LoginUserRow {
  id: number;
  username: string;
  role: string;
  permissions: string[] | null;
  ui_version: string | null;
  ui_theme: string | null;
  ui_beta_version: string | null;
}

// Şifre (ve gerekiyorsa iki adımlı kod) doğrulandıktan sonra oturumu açar:
// kilit sayacını sıfırlar, son girişi yazar, auth_token ve görünüm çerezini
// koyar. /api/auth/login ve /api/auth/mfa ortak kullanır.
export async function completeLogin(user: LoginUserRow, rememberMe: boolean, extraUpdate?: { newHash: string | null }): Promise<NextResponse> {
  await pool.query(
    `UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW(),
       password_hash = COALESCE($2, password_hash)
     WHERE id = $1`,
    [user.id, extraUpdate?.newHash ?? null]
  );
  // "Beni Hatırla" — bkz. src/lib/auth.ts REMEMBER_ME_* notu.
  const token = await signToken(
    { userId: user.id, username: user.username, role: user.role },
    rememberMe ? REMEMBER_ME_EXPIRES_IN : undefined
  );
  const response = NextResponse.json({ success: true, role: user.role, permissions: user.permissions ?? [] });
  const maxAge = rememberMe ? REMEMBER_ME_MAX_AGE_SECONDS : 60 * 60 * 12;
  response.cookies.set("auth_token", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    // JWT_EXPIRES_IN (lib/auth.ts) ile aynı süre olmalı.
    maxAge,
    path: "/",
  });
  // Görünüm tercihinin çerez kopyası (bkz. src/lib/uiThemeBoot.ts).
  response.cookies.set(
    UI_PREF_COOKIE,
    uiPrefCookieValue(resolveUiVersion(user.ui_version, resolveBetaVersion(user.ui_beta_version)), user.ui_theme),
    uiPrefCookieOptions(maxAge),
  );
  return response;
}

// İki adımlı doğrulama bekleyen giriş: şifre doğru, kod bekleniyor. Bu çerez
// oturum DEĞİLDİR (getAuthUserByToken mfaPending'li token'ı reddeder).
export const MFA_PENDING_COOKIE = "mfa_pending";
export const MFA_PENDING_MINUTES = 5;
