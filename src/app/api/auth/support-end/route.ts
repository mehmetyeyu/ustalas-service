import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser, getAuthUserByToken } from "@/lib/auth";
import { logAudit } from "@/lib/auditLog";
import { SUPPORT_RETURN_COOKIE } from "@/lib/supportSession";

// Destek oturumunu bitirir ("Süper Admin'e dön" ya da süre doldu): süper
// adminin saklanan oturumu geri yüklenir. Saklanan oturum geçersizse ikisi de
// silinir ve giriş ekranına dönülür.
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  const saved = request.cookies.get(SUPPORT_RETURN_COOKIE)?.value;
  const back = saved ? await getAuthUserByToken(saved) : null;

  if (user?.support && user.tenantId) {
    // Oturum anında geçersiz: anahtar kopyalanmış olsa da artık çalışmaz.
    await pool.query("UPDATE support_sessions SET ended_at = NOW() WHERE id = $1 AND ended_at IS NULL", [user.support.sid]);
    await logAudit({
      tenantId: user.tenantId, userId: user.userId, username: user.username, action: "support.end",
      tableName: "tenants", recordId: user.tenantId,
    });
  }

  const secure = process.env.NODE_ENV === "production";
  const ok = back?.role === "super_admin" && !back.support;
  const response = NextResponse.json({ redirect: ok ? "/super-admin" : "/admin/login" });
  response.cookies.delete(SUPPORT_RETURN_COOKIE);
  if (ok) response.cookies.set("auth_token", saved!, { httpOnly: true, secure, sameSite: "lax", maxAge: 60 * 60 * 12, path: "/" });
  else response.cookies.delete("auth_token");
  return response;
}
