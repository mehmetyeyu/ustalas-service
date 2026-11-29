import pool from "@/lib/db";

// Şifre ya da kullanıcı adı (= sıfırlama mailinin gittiği adres) başka yoldan
// değişince kullanıcının açıkta kalan "şifremi unuttum" linkleri geçersiz olur
// — ör. Yönetici personelin e-posta kullanıcı adını değiştirdiyse eski adrese
// giden link artık çalışmasın.
// tenantId verilirse yalnızca o firmanın kullanıcısıysa uygulanır (Yöneticinin
// başka firmanın kullanıcı id'siyle istek atıp onun linklerini düşürmesin).
export async function revokeResetTokens(userId: number | string, tenantId?: number | null): Promise<void> {
  await pool.query(
    `UPDATE password_reset_tokens SET used_at = NOW()
     WHERE used_at IS NULL AND user_id = $1
       AND ($2::int IS NULL OR user_id IN (SELECT id FROM users WHERE id = $1 AND tenant_id = $2))`,
    [userId, tenantId ?? null]
  );
}
