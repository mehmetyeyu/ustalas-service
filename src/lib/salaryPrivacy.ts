import { isSalaryExpenseCategory } from "@/lib/employees";

// Maaş gizliliği (kullanıcı kararı 2026-11-30): kimin ne kadar maaş/avans
// aldığını yalnızca Yönetici görür. Personel; Kasa, Masraflar, Sabit Giderler
// ve Raporlar'da bu satırları maskelenmiş görür — TUTAR AYNI kalır (kasa
// bakiyesi ve masraf toplamı Yönetici'dekiyle birebir tutsun), yalnızca kişiyi
// ele veren ad, kategori ve açıklama gizlenir. Yönetici için hiçbir şey değişmez.
//
// Maaş kaydı iki kaynaktan gelir: Çalışanlar'daki ödemeler (her zaman) ve
// Masraflar'a eski usulle maaş kategorisiyle ("Ali Maaş") girilmiş masraflar.

export const MASKED_SALARY_LABEL = "Personel gideri";

export function canSeeSalaries(user: { role: string }): boolean {
  return user.role === "admin";
}

// Masraf / sabit gider satırı — maaş kategorisindeyse kategori ve açıklama
// gizlenir, `masked: true` ile ekran düzenle/sil düğmelerini kaldırır.
export function maskExpenseRow<T extends { category: string; description: string | null }>(row: T): T & { masked?: true } {
  if (!isSalaryExpenseCategory(row.category)) return row;
  return { ...row, category: MASKED_SALARY_LABEL, description: null, masked: true };
}

interface KasaEntryLike { entry_type: string; related_account: string | null; description: string }

// Kasa satırı: personel ödemesi her zaman, maaş kategorisindeki masraf da.
export function maskKasaEntry<T extends KasaEntryLike>(e: T): T {
  if (e.entry_type === "PERSONEL") return { ...e, related_account: "Personel", description: "Personel ödemesi" };
  if (e.entry_type === "MASRAF" && e.related_account && isSalaryExpenseCategory(e.related_account)) {
    return { ...e, related_account: MASKED_SALARY_LABEL, description: "" };
  }
  return e;
}

// Personel, maskelenmiş (maaş kategorisindeki) masraf/sabit gider satırını
// düzenleyemez/silemez — düzenleseydi gerçek kategori "Personel gideri" ile
// ezilirdi. Satır yoksa false (çağıran uç kendi 404'ünü verir).
export async function isLockedSalaryRow(
  db: { query: (text: string, params: unknown[]) => Promise<{ rows: { category: string }[] }> },
  table: "expenses" | "recurring_expenses",
  id: unknown,
  tenantId: number
): Promise<boolean> {
  const { rows } = await db.query(`SELECT category FROM ${table} WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
  return !!rows[0] && isSalaryExpenseCategory(rows[0].category);
}

export const LOCKED_SALARY_ERROR = "Bu kayıt maaş bilgisi içerdiği için yalnızca Yönetici tarafından değiştirilebilir.";
