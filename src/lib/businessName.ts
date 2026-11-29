// /kayit İşletme Adı sormaz (form kısa kalsın diye) — firma bu geçici adla
// açılır, panelde "İşletme adınızı girin" uyarısı Genel Ayarlar'a yönlendirir
// (bkz. src/app/admin/layout.tsx). Ad bir yere sızarsa da okunur kalsın diye
// boş değil, anlamlı bir metin.
export const UNNAMED_BUSINESS = "Adsız İşletme";

export function isUnnamedBusiness(name: string | null | undefined): boolean {
  return (name ?? "").trim() === UNNAMED_BUSINESS;
}
