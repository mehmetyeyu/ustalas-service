// Herkese açık ama ileride kapatılabilecek / ücretliye çevrilebilecek
// modüllerin tek kontrol noktası (bkz. docs/calisanlar-tasarim.md §8). Menü,
// sayfa koruması ve API uçları YALNIZCA buraya bakar.
//
// Çalışanlar'ı ücretli yapmak için: ADDONS'a "employees" ekle (src/lib/addons.ts
// + tenant_addons CHECK), burada `addons.includes("employees")` döndür,
// ADDON_RESOURCES'a employees: "employees" ekle, menüde addon: "employees" ver.
// O gün modülü kullanan firmalara Süper Admin'den toplu grant verilebilir.
export function isEmployeesEnabled(_tenant: { addons?: readonly string[] | null }): boolean {
  return true;
}
