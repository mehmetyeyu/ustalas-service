import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { hasPermission } from "@/lib/permissions";
import { NOT_FOUND_BODY, parseDbId } from "@/lib/apiInput";
import { invalidBody, readJson } from "@/lib/apiBody";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "suppliers.edit")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { name } = reqBody;
    if (!name || !String(name).trim()) {
      return NextResponse.json({ error: "Tedarikçi adı zorunludur." }, { status: 400 });
    }

    const result = await pool.query("UPDATE suppliers SET name = $1 WHERE id = $2 AND tenant_id = $3", [String(name).trim(), id, user.tenantId]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  if (!hasPermission(user, "suppliers.delete")) return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const { id } = await params;
    if (!parseDbId(id)) return NextResponse.json(NOT_FOUND_BODY, { status: 404 });
    const result = await pool.query("DELETE FROM suppliers WHERE id = $1 AND tenant_id = $2", [id, user.tenantId]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Tedarikçi bulunamadı." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
