// products tablosuna "varsa güncelle" yazan sorguların ON CONFLICT hedefleri.
// database/schema.sql'deki benzersiz indekslerle (products_code_batch_unique,
// products_code_nodate_unique) BİREBİR aynı olmalı, yoksa Postgres sorguyu
// "no unique or exclusion constraint matching the ON CONFLICT specification"
// ile reddeder. Konum (location) indekse eklenince Excel içe aktarma uçları
// eski hedefte kalmış, 2026-09-23 → 2026-12-11 arası her yükleme düşmüştü.
// İndeks değişirse burası ve productConflict.test.ts birlikte değişir.

// Üretim haftası/yılı olan parti.
export const PRODUCT_DATED_CONFLICT =
  "ON CONFLICT (tenant_id, code, production_year, production_week, COALESCE(supplier, ''), COALESCE(location, '')) WHERE production_year IS NOT NULL";

// Tarihsiz (temel) satır.
export const PRODUCT_NODATE_CONFLICT =
  "ON CONFLICT (tenant_id, code, COALESCE(location, '')) WHERE production_year IS NULL";
