import { NextRequest, NextResponse } from "next/server";
import QRCode from "qrcode";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { readJson, invalidBody } from "@/lib/apiBody";
import {
  TotpConfigError, decryptSecret, encryptSecret, generateBackupCodes, generateTotpSecret, hashBackupCode,
  isTotpConfigured, otpauthUri, verifyTotp,
} from "@/lib/totp";

// Süper admin iki adımlı doğrulama kurulumu (bkz. src/lib/totp.ts).
//   GET                      → durum
//   POST {action:"setup"}    → yeni anahtar + QR (henüz etkin değil)
//   POST {action:"enable", code}  → ilk kodla etkinleştir; yedek kodlar bir kez gösterilir; tüm oturumlar düşer
//   POST {action:"disable", code} → geçerli kodla kapat
//   POST {action:"backup", code}  → geçerli kodla yedek kodları yenile
async function superAdmin() {
  const user = await getAuthUser();
  if (!user || user.role !== "super_admin" || user.support) return null;
  return user;
}

export async function GET() {
  const user = await superAdmin();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  const { rows } = await pool.query(
    "SELECT totp_enabled_at, COALESCE(array_length(totp_backup_hashes, 1), 0) AS backup_remaining FROM users WHERE id = $1",
    [user.userId]
  );
  return NextResponse.json({ configured: isTotpConfigured(), enabled: !!rows[0]?.totp_enabled_at, enabled_at: rows[0]?.totp_enabled_at ?? null, backup_remaining: rows[0]?.backup_remaining ?? 0 });
}

export async function POST(request: NextRequest) {
  const user = await superAdmin();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  const body = await readJson(request);
  if (!body) return invalidBody();
  const action = String(body.action ?? "");
  const code = String(body.code ?? "").trim();

  try {
    const row = (await pool.query(
      "SELECT username, totp_secret_enc, totp_enabled_at, totp_last_step, totp_backup_hashes FROM users WHERE id = $1", [user.userId]
    )).rows[0];

    // Etkin hesapta geçerli bir Authenticator kodu (yedek kod değil) ister.
    const checkCode = async (): Promise<boolean> => {
      if (!row.totp_secret_enc) return false;
      const step = verifyTotp(decryptSecret(row.totp_secret_enc), code, row.totp_last_step != null ? Number(row.totp_last_step) : null);
      if (step === null) return false;
      const upd = await pool.query("UPDATE users SET totp_last_step = $2 WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)", [user.userId, step]);
      return !!upd.rowCount;
    };

    if (action === "setup") {
      if (row.totp_enabled_at) return NextResponse.json({ error: "İki adımlı doğrulama zaten açık." }, { status: 409 });
      const secret = generateTotpSecret();
      await pool.query("UPDATE users SET totp_secret_enc = $2, totp_last_step = NULL WHERE id = $1", [user.userId, encryptSecret(secret)]);
      const uri = otpauthUri(secret, row.username);
      const qr = await QRCode.toString(uri, { type: "svg", margin: 1, width: 220, errorCorrectionLevel: "M" });
      return NextResponse.json({ secret: secret.replace(/(.{4})/g, "$1 ").trim(), qr_svg: qr });
    }

    if (action === "enable") {
      if (row.totp_enabled_at) return NextResponse.json({ error: "İki adımlı doğrulama zaten açık." }, { status: 409 });
      if (!(await checkCode())) return NextResponse.json({ error: "Kod hatalı. Telefondaki güncel kodu girin." }, { status: 400 });
      const backup = generateBackupCodes();
      // Açılınca tüm oturumlar düşer: yeniden girişte kod sorulur.
      await pool.query(
        "UPDATE users SET totp_enabled_at = NOW(), totp_backup_hashes = $2, tokens_invalid_before = NOW() WHERE id = $1",
        [user.userId, backup.map(hashBackupCode)]
      );
      return NextResponse.json({ backup_codes: backup });
    }

    if (action === "disable" || action === "backup") {
      if (!row.totp_enabled_at) return NextResponse.json({ error: "İki adımlı doğrulama açık değil." }, { status: 409 });
      if (!(await checkCode())) return NextResponse.json({ error: "Kod hatalı." }, { status: 400 });
      if (action === "disable") {
        await pool.query("UPDATE users SET totp_enabled_at = NULL, totp_secret_enc = NULL, totp_last_step = NULL, totp_backup_hashes = NULL WHERE id = $1", [user.userId]);
        return NextResponse.json({ success: true });
      }
      const backup = generateBackupCodes();
      await pool.query("UPDATE users SET totp_backup_hashes = $2 WHERE id = $1", [user.userId, backup.map(hashBackupCode)]);
      return NextResponse.json({ backup_codes: backup });
    }

    return NextResponse.json({ error: "Geçersiz işlem." }, { status: 400 });
  } catch (error) {
    if (error instanceof TotpConfigError) return NextResponse.json({ error: error.message }, { status: 503 });
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
