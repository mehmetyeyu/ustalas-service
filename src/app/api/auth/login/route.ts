import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { BCRYPT_COST } from "@/lib/password";
import pool from "@/lib/db";
import { UI_PREF_COOKIE, uiPrefCookieOptions, uiPrefCookieValue } from "@/lib/uiThemeBoot";
import { resolveBetaVersion, resolveUiVersion } from "@/lib/uiVersion";
import { signToken, REMEMBER_ME_EXPIRES_IN, REMEMBER_ME_MAX_AGE_SECONDS } from "@/lib/auth";
import { invalidBody, readJson } from "@/lib/apiBody";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export async function POST(request: NextRequest) {
  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { code, username, password, rememberMe } = reqBody;

    if (!code || !username || !password) {
      return NextResponse.json(
        { error: "Firma kodu, kullanıcı adı ve şifre zorunludur." },
        { status: 400 }
      );
    }

    // username artık tenant bazında benzersiz (bkz. database/schema.sql
    // users_tenant_username_unique) — Firma Kodu, hangi tenant'ta arandığını
    // belirler. Kod bulunamazsa da, o firmada kullanıcı yoksa da aynı generic
    // hataya düşer (mevcut enumeration-gizleme felsefesiyle tutarlı).
    const result = await pool.query(
      `SELECT u.*, t.is_active AS tenant_is_active
       FROM tenants t
       JOIN users u ON u.tenant_id = t.id
       WHERE t.code = $1 AND u.username = $2
       LIMIT 1`,
      [String(code).trim(), String(username)]
    );

    const user = result.rows[0];
    if (!user) {
      return NextResponse.json(
        { error: "Kullanıcı adı veya şifre hatalı." },
        { status: 401 }
      );
    }

    // Firma askıya alınmışsa da aynı dala düşer — daha önce bu kontrol
    // yalnızca src/lib/auth.ts:getAuthUserByToken'da (her API isteğinde)
    // vardı, login'in kendisinde hiç yoktu.
    if (!user.is_active || user.tenant_is_active === false) {
      return NextResponse.json(
        { error: "Bu hesap devre dışı bırakılmış. Yöneticinizle iletişime geçin." },
        { status: 403 }
      );
    }

    // Art arda başarısız denemede hesap geçici kilitlenir (brute-force koruması).
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const remainingMin = Math.ceil(
        (new Date(user.locked_until).getTime() - Date.now()) / 60000
      );
      return NextResponse.json(
        { error: `Çok fazla başarısız deneme. ${remainingMin} dakika sonra tekrar deneyin.` },
        { status: 429 }
      );
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      const attempts = user.failed_attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await pool.query(
          `UPDATE users SET failed_attempts = 0,
             locked_until = NOW() + INTERVAL '${LOCK_MINUTES} minutes' WHERE id = $1`,
          [user.id]
        );
      } else {
        await pool.query("UPDATE users SET failed_attempts = $1 WHERE id = $2", [
          attempts,
          user.id,
        ]);
      }
      return NextResponse.json(
        { error: "Kullanıcı adı veya şifre hatalı." },
        { status: 401 }
      );
    }

    // Hash standart cost'ta değilse (bkz. src/lib/password.ts) doğru şifre
    // elimizdeyken yeniden yazılır — aynı UPDATE içinde, ayrı sorgu yok.
    // tokens_invalid_before'a dokunulmaz: şifre aynı, diğer oturumlar düşmez.
    const newHash = bcrypt.getRounds(user.password_hash) !== BCRYPT_COST
      ? await bcrypt.hash(password, BCRYPT_COST)
      : null;
    await pool.query(
      `UPDATE users SET failed_attempts = 0, locked_until = NULL, last_login_at = NOW(),
         password_hash = COALESCE($2, password_hash)
       WHERE id = $1`,
      [user.id, newHash]
    );

    // "Beni Hatırla" — bkz. src/lib/auth.ts REMEMBER_ME_* notu, işaretlenmezse
    // davranış hiç değişmez (JWT_EXPIRES_IN + 12 saatlik cookie).
    const token = await signToken(
      { userId: user.id, username: user.username, role: user.role },
      rememberMe === true ? REMEMBER_ME_EXPIRES_IN : undefined
    );

    const response = NextResponse.json({
      success: true,
      role: user.role,
      permissions: user.permissions ?? [],
    });
    response.cookies.set("auth_token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      // JWT_EXPIRES_IN (lib/auth.ts) ile aynı süre olmalı, cookie ömrü token'ı
      // aşarsa geçersiz token tarayıcıda gereksiz yere tutulur.
      maxAge: rememberMe === true ? REMEMBER_ME_MAX_AGE_SECONDS : 60 * 60 * 12,
      path: "/",
    });
    // Görünüm tercihinin çerez kopyası — girişten sonraki ilk sayfa doğru
    // görünümle çizilsin (bkz. src/lib/uiThemeBoot.ts). Oturumla aynı ömür.
    response.cookies.set(
      UI_PREF_COOKIE,
      uiPrefCookieValue(resolveUiVersion(user.ui_version, resolveBetaVersion(user.ui_beta_version)), user.ui_theme),
      uiPrefCookieOptions(rememberMe === true ? REMEMBER_ME_MAX_AGE_SECONDS : 60 * 60 * 12),
    );

    return response;
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      { error: "Sunucu hatası oluştu." },
      { status: 500 }
    );
  }
}
