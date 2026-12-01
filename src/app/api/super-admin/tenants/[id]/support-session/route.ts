import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser, signToken } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { readJson } from "@/lib/apiBody";
import { SUPPORT_REASON_MIN, SUPPORT_RETURN_COOKIE, SUPPORT_SESSION_MINUTES } from "@/lib/supportSession";

// Süper Admin → firma "Giriş Yap" (bkz. src/lib/supportSession.ts). Firmanın
// ana yöneticisi adına en fazla 10 dakikalık oturum açar; süper adminin kendi
// oturumu ayrı bir çerezde saklanır. Giriş firmanın Aktivite Geçmişi'ne düşer.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user || user.role !== "super_admin") return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });
  if (user.support) return NextResponse.json({ error: "Zaten bir destek oturumundasınız." }, { status: 409 });
  // Firmalara giriş yalnızca iki adımlı doğrulaması açık süper admin için
  // (şifresi sızan hesap bütün firmalara giremesin).
  const mfa = await pool.query("SELECT totp_enabled_at FROM users WHERE id = $1", [user.userId]);
  if (!mfa.rows[0]?.totp_enabled_at) {
    return NextResponse.json({ error: "Firmalara giriş için önce iki adımlı doğrulamayı açın (Süper Admin › Güvenlik)." }, { status: 403 });
  }
  const tenantId = parseDbId((await params).id);
  if (!tenantId) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
  const body = (await readJson(request)) ?? {};
  const readOnly = body.allow_edit !== true;
  // Düzenleme izni sebepsiz açılamaz; sebep firmanın Aktivite Geçmişi'ne düşer.
  const reason = String(body.reason ?? "").trim().slice(0, 500);
  if (!readOnly && reason.length < SUPPORT_REASON_MIN) {
    return NextResponse.json({ error: "Düzenleme izni için sebep yazın (en az 5 karakter)." }, { status: 400 });
  }

  try {
    const { rows } = await pool.query<{ id: number; username: string; tenant_name: string; tenant_active: boolean }>(
      `SELECT u.id, u.username, t.name AS tenant_name, t.is_active AS tenant_active
       FROM tenants t JOIN users u ON u.tenant_id = t.id AND u.is_primary_admin AND u.is_active
       WHERE t.id = $1 AND NOT t.is_platform`,
      [tenantId]
    );
    const admin = rows[0];
    if (!admin) return NextResponse.json({ error: "Firmanın aktif ana yöneticisi bulunamadı." }, { status: 404 });
    if (!admin.tenant_active) return NextResponse.json({ error: "Pasif firmaya giriş yapılamaz; önce Aktif Yap." }, { status: 409 });

    const expMs = Date.now() + SUPPORT_SESSION_MINUTES * 60 * 1000;
    const sid = (await pool.query<{ id: number }>(
      `INSERT INTO support_sessions (tenant_id, by_user_id, as_user_id, read_only, reason, expires_at)
       VALUES ($1, $2, $3, $4, $5, to_timestamp($6 / 1000.0)) RETURNING id`,
      [tenantId, user.userId, admin.id, readOnly, reason || null, expMs]
    )).rows[0].id;
    const token = await signToken(
      { userId: admin.id, username: admin.username, role: "admin", support: { sid, byUserId: user.userId, byUsername: user.username, readOnly, expMs } },
      `${SUPPORT_SESSION_MINUTES}m`
    );
    await logAudit({
      tenantId, userId: admin.id, username: `${user.username} (destek)`, action: "support.start", tableName: "tenants",
      recordId: tenantId, detail: readOnly ? "Salt okunur, 10 dk" : `Düzenleme izinli, 10 dk — Sebep: ${reason}`,
    });

    const current = request.cookies.get("auth_token")?.value;
    const response = NextResponse.json({ redirect: "/admin/orders", tenant_name: admin.tenant_name });
    const secure = process.env.NODE_ENV === "production";
    if (current) {
      response.cookies.set(SUPPORT_RETURN_COOKIE, current, { httpOnly: true, secure, sameSite: "lax", maxAge: 60 * 60 * 12, path: "/" });
    }
    response.cookies.set("auth_token", token, { httpOnly: true, secure, sameSite: "lax", maxAge: SUPPORT_SESSION_MINUTES * 60, path: "/" });
    return response;
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
