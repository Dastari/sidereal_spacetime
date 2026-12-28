import { describe, expect, it } from "vitest";
import { lotsOf, readOrigins, takeLot } from "./goods-origin";

describe("origins of goods that are set aside (#2287)", () => {
  it("uses bought units first and gives back what was made, unit by unit", () => {
    const goods = { wire: 10 },
      origins = { crafted: { wire: 4 }, shop: { wire: 5 } };
    expect(takeLot(goods, origins, { wire: 7 })).toEqual({
      crafted: { wire: 1 },
      shop: { wire: 5 },
    });
    expect([goods, origins]).toEqual([
      { wire: 3 },
      { crafted: { wire: 3 }, shop: {} },
    ]);
    expect(lotsOf("wire", 3, origins)).toEqual([
      { source: "crafted", quantity: 3 },
    ]);
  });
  it("reads an order from before, where one mark stood for all of a kind", () => {
    const goods = { wire: 10, glass: 2 };
    expect(readOrigins('["wire","gone"]', goods)).toEqual({
      crafted: { wire: 10 },
      shop: {},
    });
    expect(readOrigins("", goods)).toEqual({ crafted: {}, shop: {} });
  });
});
