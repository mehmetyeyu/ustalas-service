import { NextResponse } from "next/server";
import { getAuthUser, hasUserAddon } from "@/lib/auth";
import { ADDONS } from "@/lib/addons";
import { getSessionSettings } from "@/lib/settings";
import { UI_PREF_COOKIE, uiPrefCookieOptions, uiPrefCookieValue } from "@/lib/uiThemeBoot";
import { CURRENT_UI_VERSION } from "@/lib/uiVersion";

export async function GET() {
  const user = await getAuthUser();
  if (!user) return NextResponse.json({ error: "Yetkisiz." }, { status: 401 });
  // Firma adı/logo (header, bkz. admin/layout.tsx — paylaşılan deploymentta
  // her firma kendi adını görür), Sipariş No/Plaka zorunluluğu ("/" ekranı ve
  // admin-only /api/settings'i çağıramayan personel için), ödeme tipleri,
  // depolama gecikme eşiği ve siparişlerin varsayılan tarih filtresi — hepsi
  // tek sorguda (bkz. getSessionSettings). İstemci bunları AuthContext
  // store'unda tutar, sayfalar ayrıca istek atmaz.
  const settings = await getSessionSettings(user.tenantId!);
  const response = NextResponse.json({
    username: user.username, role: user.role, permissions: user.permissions ?? [],
    billing_status: user.billingStatus ?? null, trial_ends_at: user.trialEndsAt ?? null, plan: user.plan ?? null,
    billing_cancel_at_period_end: user.billingCancelAtPeriodEnd ?? false, billing_period_ends_at: user.billingPeriodEndsAt ?? null,
    billing_last_payment_error: user.billingLastPaymentError ?? null,
    // Kullanılabilir ek özellikler (hak + ücretli abonelik) — menü ve ekranlar
    // ek istek atmadan karar verir.
    addons: ADDONS.filter((a) => hasUserAddon(user, a)),
    is_primary_admin: user.isPrimaryAdmin ?? false, onboarding_tour_completed_at: user.onboardingTourCompletedAt ?? null,
    // Süper Admin destek oturumu (bkz. src/lib/supportSession.ts) — şerit ve geri sayım.
    support: user.support ? { by: user.support.byUsername, read_only: user.support.readOnly, exp_ms: user.support.expMs } : null,
    ui_version: user.uiVersion ?? CURRENT_UI_VERSION, ui_theme: user.uiTheme ?? "system", ui_beta_version: user.uiBetaVersion ?? null,
    ...settings,
  });
  // Görünüm tercihinin çerez kopyasını tazeler (bkz. src/lib/uiThemeBoot.ts)
  // — başka cihazda değişen tercih ve deploy öncesi açılmış oturumlar için.
  response.cookies.set(UI_PREF_COOKIE, uiPrefCookieValue(user.uiVersion, user.uiTheme), uiPrefCookieOptions());
  return response;
}
