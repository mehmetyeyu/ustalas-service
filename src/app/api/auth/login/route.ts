import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { BCRYPT_COST } from "@/lib/password";
import pool from "@/lib/db";
import { signToken } from "@/lib/auth";
import { MFA_PENDING_COOKIE, MFA_PENDING_MINUTES, completeLogin } from "@/lib/loginSession";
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
    // elimizdeyken yeniden yazılır. tokens_invalid_before'a dokunulmaz.
    const newHash = bcrypt.getRounds(user.password_hash) !== BCRYPT_COST
      ? await bcrypt.hash(password, BCRYPT_COST)
      : null;

    // İki adımlı doğrulama açıksa (şimdilik yalnızca süper admin, bkz.
    // src/lib/totp.ts) oturum açılmaz: 5 dakikalık "kod bekleniyor" çerezi
    // verilir, oturumu /api/auth/mfa açar. Kilit sayacı burada sıfırlanmaz —
    // şifreyi bilen biri kod denemelerinde de aynı sayaca takılsın.
    if (user.totp_enabled_at) {
      if (newHash) await pool.query("UPDATE users SET password_hash = $2 WHERE id = $1", [user.id, newHash]);
      const pending = await signToken(
        { userId: user.id, username: user.username, role: user.role, mfaPending: true, rememberMe: rememberMe === true },
        `${MFA_PENDING_MINUTES}m`
      );
      const response = NextResponse.json({ mfa_required: true });
      response.cookies.set(MFA_PENDING_COOKIE, pending, {
        httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict",
        maxAge: MFA_PENDING_MINUTES * 60, path: "/api/auth/mfa",
      });
      return response;
    }

    return await completeLogin(user, rememberMe === true, { newHash });
  } catch (error) {
    console.error("Login error:", error);
    return NextResponse.json(
      { error: "Sunucu hatası oluştu." },
      { status: 500 }
    );
  }
}
