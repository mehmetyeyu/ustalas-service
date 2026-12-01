import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getAuthUser } from "@/lib/auth";
import { provisionTenant } from "@/lib/provisionTenant";
import { getPlatformPricing } from "@/lib/platformPricing";
import { invalidBody, readJson } from "@/lib/apiBody";

// Süper Admin Paneli — hiçbir gerçek müşteriye ait olmayan, tüm firmaları
// (tenants) yönetebilen ayrı bir üst-düzey rol (bkz. src/app/super-admin/,
// scripts/create-super-admin.mjs). Mevcut hasPermission/RESOURCE_ACTIONS
// sistemine hiç girmez — Kullanıcılar/Genel Ayarlar sayfalarının
// `role === 'admin'` kontrolüyle aynı desende, doğrudan role kontrolü.
export async function GET() {
  const user = await getAuthUser();
  if (!user || user.role !== "super_admin") return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    // platformPricing, tenant listesiyle PARALEL çekilir (birbirinden
    // bağımsız) — MRR tahmini (bkz. src/app/super-admin/page.tsx) sadece
    // platform_pricing'teki SABİT TL fiyatı üzerinden yapılıyor, her tenant
    // için ayrı ayrı iyzico'ya sorup gerçek plan fiyatını çekmek gereksiz
    // N+1 çağrı olurdu — tahmini/gösterge amaçlı bir rakam.
    const [result, platformPricing] = await Promise.all([
      pool.query(
        `SELECT id, name, code, slug, is_active, created_at, contact_name, contact_email, contact_phone,
                billing_status, trial_ends_at, plan, billing_cancel_at_period_end, billing_period_ends_at,
                billing_last_payment_error, billing_entity_type, billing_tax_id, billing_tax_office,
                billing_invoice_title, billing_city, billing_district, billing_address,
                COALESCE((SELECT json_agg(json_build_object('addon', a.addon, 'source', a.source, 'price_paid', a.price_paid,
                                                            'created_at', a.created_at, 'revoked_at', a.revoked_at))
                          FROM tenant_addons a WHERE a.tenant_id = tenants.id), '[]'::json) AS addons
         FROM tenants WHERE is_platform = false
         ORDER BY created_at DESC`
      ),
      getPlatformPricing(),
    ]);
    return NextResponse.json({ tenants: result.rows, platformPricing });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}

// Yeni bir firma oluşturur — scripts/create-tenant.mjs'in yaptığının
// AYNISI, ama panelden: mevcut, zaten test edilmiş provisionTenant()
// (src/lib/provisionTenant.ts) doğrudan çağrılır.
export async function POST(request: NextRequest) {
  const user = await getAuthUser();
  if (!user || user.role !== "super_admin") return NextResponse.json({ error: "Yetkisiz." }, { status: 403 });

  try {
    const reqBody = await readJson(request);
    if (!reqBody) return invalidBody();
    const { tenantName, adminUsername, adminPassword, contactName, contactEmail, contactPhone } = reqBody;
    if (!tenantName || !String(tenantName).trim()) {
      return NextResponse.json({ error: "Firma adı zorunludur." }, { status: 400 });
    }
    if (!adminUsername || !String(adminUsername).trim()) {
      return NextResponse.json({ error: "Yönetici kullanıcı adı zorunludur." }, { status: 400 });
    }
    if (!adminPassword || String(adminPassword).length < 6) {
      return NextResponse.json({ error: "Şifre en az 6 karakter olmalıdır." }, { status: 400 });
    }

    const result = await provisionTenant({
      tenantName: String(tenantName),
      adminUsername: String(adminUsername),
      adminPassword: String(adminPassword),
      contactName: contactName ? String(contactName) : undefined,
      contactEmail: contactEmail ? String(contactEmail) : undefined,
      contactPhone: contactPhone ? String(contactPhone) : undefined,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "Bu firma adı ya da kullanıcı adı zaten kullanılıyor." }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : "Sunucu hatası.";
    console.error(error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
