import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import bcrypt from "bcryptjs";
import pool from "@/lib/db";
import { BCRYPT_COST } from "@/lib/password";
import { PASSWORD_MAX_LENGTH } from "@/lib/email/validate";
import { invalidBody, readJson } from "@/lib/apiBody";

// "Şifremi unuttum" mailindeki linkle yeni şifre belirleme (bkz.
// forgot-password). Token tek kullanımlık; kullanılınca kullanıcının diğer
// açık linkleri de geçersiz olur. Şifre değişince tüm açık oturumlar kapanır
// (tokens_invalid_before) ve hesap kilidi kalkar. Otomatik giriş yapılmaz —
// girişe Firma Kodu dolu yönlendirilir.
export async function POST(request: NextRequest) {
  const client = await pool.connect();
  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { token, password } = reqBody;
    const tokenStr = String(token ?? "");
    const passwordStr = String(password ?? "");
    if (!tokenStr) return NextResponse.json({ error: "Link geçersiz." }, { status: 400 });
    if (passwordStr.length < 6) {
      return NextResponse.json({ error: "Şifre en az 6 karakter olmalıdır." }, { status: 400 });
    }
    if (passwordStr.length > PASSWORD_MAX_LENGTH) {
      return NextResponse.json({ error: `Şifre en fazla ${PASSWORD_MAX_LENGTH} karakter olabilir.` }, { status: 400 });
    }
    if (tokenStr.length > 100) return NextResponse.json({ error: "Link geçersiz." }, { status: 400 });

    await client.query("BEGIN");
    const { rows } = await client.query<{ user_id: number; code: string }>(
      `SELECT p.user_id, t.code
       FROM password_reset_tokens p
       JOIN users u ON u.id = p.user_id
       JOIN tenants t ON t.id = u.tenant_id
       WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > NOW()
         AND u.is_active AND t.is_active
       FOR UPDATE OF p`,
      [createHash("sha256").update(tokenStr).digest("hex")]
    );
    const row = rows[0];
    if (!row) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Bu link geçersiz ya da süresi dolmuş. Giriş sayfasından yeniden isteyin." }, { status: 400 });
    }

    const hash = await bcrypt.hash(passwordStr, BCRYPT_COST);
    await client.query(
      `UPDATE users SET password_hash = $1, tokens_invalid_before = NOW(), failed_attempts = 0, locked_until = NULL
       WHERE id = $2`,
      [hash, row.user_id]
    );
    await client.query(
      "UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL",
      [row.user_id]
    );
    await client.query("COMMIT");
    return NextResponse.json({ success: true, code: row.code });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  } finally {
    client.release();
  }
}
