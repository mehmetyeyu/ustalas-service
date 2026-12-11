import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_DATED_CONFLICT, PRODUCT_NODATE_CONFLICT } from "./productConflict";

// Şemadaki indeks tanımının son hali (dosyada birden çok CREATE olabilir).
function lastIndexDef(schema: string, name: string): string {
  const defs = [...schema.matchAll(new RegExp(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ON products\\((.+)\\) (WHERE .+);`, "g"))];
  expect(defs.length).toBeGreaterThan(0);
  const m = defs[defs.length - 1];
  return `ON CONFLICT (${m[1]}) ${m[2]}`;
}

describe("products ON CONFLICT hedefleri", () => {
  const schema = readFileSync(join(__dirname, "../../database/schema.sql"), "utf8");
  it("şemadaki benzersiz indekslerle aynı", () => {
    expect(PRODUCT_DATED_CONFLICT).toBe(lastIndexDef(schema, "products_code_batch_unique"));
    expect(PRODUCT_NODATE_CONFLICT).toBe(lastIndexDef(schema, "products_code_nodate_unique"));
  });
  it("products'a ON CONFLICT yazan kod sabitleri kullanır", () => {
    for (const f of ["src/app/api/products/route.ts", "src/app/api/products/import/route.ts", "src/app/api/orders/import/route.ts"]) {
      const src = readFileSync(join(__dirname, "../..", f), "utf8");
      expect(src, f).not.toMatch(/ON CONFLICT \(tenant_id, code/);
    }
  });
});
