import { describe, expect, it } from "vitest";
import { readJson } from "./apiBody";

const req = (body: string) => new Request("http://x", { method: "POST", body, headers: { "Content-Type": "application/json" } });

describe("readJson", () => {
  it("geçerli nesne ve diziyi olduğu gibi döner", async () => {
    expect(await readJson(req('{"a":1}'))).toEqual({ a: 1 });
    expect(await readJson(req("[1,2]"))).toEqual([1, 2]);
  });
  it("bozuk, boş ya da nesne olmayan gövdede null (500 değil)", async () => {
    for (const b of ["{bozuk", "", "null", "5", '"x"']) expect(await readJson(req(b))).toBeNull();
  });
});
