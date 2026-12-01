import { NextResponse } from "next/server";
import { getAuthUser } from "@/lib/auth";
import { accountingGuard, supplierPaymentOptionsFor } from "@/lib/purchasesServer";

// Alış faturası formundaki "Şimdi ödendi" seçenekleri (Genel Ayarlar admin'e
// özel olduğundan personel ayarları okuyamaz).
export async function GET() {
  const user = await getAuthUser();
  const denied = accountingGuard(user, "suppliers.manage_balance");
  if (denied) return denied;
  try {
    return NextResponse.json({ payment_options: await supplierPaymentOptionsFor(user!.tenantId!) });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Sunucu hatası." }, { status: 500 });
  }
}
