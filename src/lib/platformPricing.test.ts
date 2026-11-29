import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("./db", () => ({ default: { query: (...a: unknown[]) => query(...a) } }));
const getPricingPlan = vi.fn();
const createPricingPlan = vi.fn();
vi.mock("./iyzico", async (orig) => {
  const real = await orig<typeof import("./iyzico")>();
  return { ...real, getPricingPlan: (...a: unknown[]) => getPricingPlan(...a), createPricingPlan: (...a: unknown[]) => createPricingPlan(...a) };
});
vi.stubEnv("IYZICO_PRODUCT_REF", "prod-ref");

const { ensurePricingPlanRef } = await import("./platformPricing");
const { IyzicoError } = await import("./iyzico");

beforeEach(() => {
  query.mockReset(); getPricingPlan.mockReset(); createPricingPlan.mockReset();
  query.mockImplementation(async (sql: string) =>
    sql.startsWith("SELECT")
      ? { rows: [{ monthly_price: "1216.87", yearly_price: "12000", monthly_pricing_plan_ref: "eski-ref", yearly_pricing_plan_ref: "y-ref" }] }
      : { rows: [] });
  createPricingPlan.mockResolvedValue({ referenceCode: "yeni-ref" });
});

describe("ensurePricingPlanRef", () => {
  it("plan duruyor ve fiyat aynıysa mevcut referans", async () => {
    getPricingPlan.mockResolvedValue({ price: 1216.87 });
    expect(await ensurePricingPlanRef("monthly")).toEqual({ price: 1216.87, pricingPlanRef: "eski-ref" });
    expect(createPricingPlan).not.toHaveBeenCalled();
  });
  it("iyzico 'plan bulunamadı' derse yeni plan oluşturur", async () => {
    getPricingPlan.mockRejectedValue(new IyzicoError("bulunamadı", 422, "201050"));
    expect((await ensurePricingPlanRef("monthly")).pricingPlanRef).toBe("yeni-ref");
  });
  it("fiyat farklıysa yeni plan oluşturur", async () => {
    getPricingPlan.mockResolvedValue({ price: 999 });
    expect((await ensurePricingPlanRef("monthly")).pricingPlanRef).toBe("yeni-ref");
  });
  it.each([
    ["anahtar reddi", new IyzicoError("Authentication failed!", 401, "8")],
    ["ağ hatası", new TypeError("fetch failed")],
  ])("%s: yeni plan OLUŞTURMAZ, hatayı fırlatır", async (_, err) => {
    getPricingPlan.mockRejectedValue(err);
    await expect(ensurePricingPlanRef("monthly")).rejects.toBe(err);
    expect(createPricingPlan).not.toHaveBeenCalled();
    expect(query.mock.calls.some(([sql]) => String(sql).startsWith("UPDATE"))).toBe(false);
  });
});
