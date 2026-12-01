import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { verifyMfaPendingToken } from "@/lib/auth";
import { readJson, invalidBody } from "@/lib/apiBody";
import { MFA_PENDING_COOKIE, completeLogin } from "@/lib/loginSession";
import { TotpConfigError, decryptSecret, hashBackupCode, verifyTotp } from "@/lib/totp";

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

// Girişin ikinci adımı: şifre doğrulandıktan sonra verilen "kod bekleniyor"
// çereziyle (5 dk) Authenticator kodu ya da yedek kod. Yanlış denemeler
// şifreyle aynı kilit sayacına sayılır (5 yanlışta 15 dk kilit); hız sınırı
// middleware'de (giriş ile aynı).
export async function POST(request: NextRequest) {
  const pendingRaw = request.cookies.get(MFA_PENDING_COOKIE)?.value;
  const pending = pendingRaw ? await verifyMfaPendingToken(pendingRaw) : null;
  if (!pending) return NextResponse.json({ error: "Giriş süresi doldu, şifrenizle yeniden giriş yapın.", restart: true }, { status: 401 });
  const body = await readJson(request);
  if (!body) return invalidBody();
  const code = String(body.code ?? "").trim();
  if (!code) return NextResponse.json({ error: "Doğrulama kodunu girin." }, { status: 400 });

  try {
    const { rows } = await pool.query(
      `SELECT u.*, t.is_active AS tenant_is_active FROM users u LEFT JOIN tenants t ON t.id = u.tenant_id WHERE u.id = $1`,
      [pending.userId]
    );
    const user = rows[0];
    if (!user || !user.is_active || user.tenant_is_active === false || !user.totp_enabled_at || !user.totp_secret_enc) {
      return NextResponse.json({ error: "Giriş süresi doldu, şifrenizle yeniden giriş yapın.", restart: true }, { status: 401 });
    }
    if (user.locked_until && new Date(user.locked_until) > new Date()) {
      const remainingMin = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
      return NextResponse.json({ error: `Çok fazla başarısız deneme. ${remainingMin} dakika sonra tekrar deneyin.` }, { status: 429 });
    }

    let ok = false;
    if (/^\d{6}$/.test(code.replace(/\s/g, ""))) {
      const step = verifyTotp(decryptSecret(user.totp_secret_enc), code, user.totp_last_step != null ? Number(user.totp_last_step) : null);
      if (step !== null) {
        // Aynı kod ikinci kez kullanılamasın (eşzamanlı iki istek de).
        const upd = await pool.query(
          "UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)", [user.id, step]
        );
        ok = !!upd.rowCount;
      }
    } else {
      // Yedek kod: tek kullanımlık, kullanılan listeden silinir.
      const h = hashBackupCode(code);
      const upd = await pool.query(
        "UPDATE users SET totp_backup_hashes = array_remove(totp_backup_hashes, $2) WHERE id = $1 AND $2 = ANY(totp_backup_hashes)",
        [user.id, h]
      );
      ok = !!upd.rowCount;
    }

    if (!ok) {
      const attempts = (user.failed_attempts ?? 0) + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await pool.query(`UPDATE users SET failed_attempts = 0, locked_until = NOW() + INTERVAL '${LOCK_MINUTES} minutes' WHERE id = $1`, [user.id]);
      } else {
        await pool.query("UPDATE users SET failed_attempts = $1 WHERE id = $2", [attempts, user.id]);
      }
      return NextResponse.json({ error: "Kod hatalı ya da az önce kullanıldı. Uygulamada yeni kodun çıkmasını bekleyip tekrar deneyin." }, { status: 401 });
    }

    const response = await completeLogin(user, pending.rememberMe === true);
    response.cookies.set(MFA_PENDING_COOKIE, "", { maxAge: 0, path: "/api/auth/mfa" });
    return response;
  } catch (error) {
    if (error instanceof TotpConfigError) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
