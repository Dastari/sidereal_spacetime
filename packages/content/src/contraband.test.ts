import { expect, it } from "vitest";
import { CONSUMABLE_EFFECTS } from "./consumables";
import { CONTRABAND_DEFINITIONS, isContraband } from "./contraband";
import { ARMOURY_ENTRIES } from "./gear-sets";
import { inventoryDefinition } from "./inventory";
import { shopGoods, shopOffers, STATION_SHOPS } from "./station-shops";

it("keeps contraband out of every shop and the armoury", () => {
  expect(CONTRABAND_DEFINITIONS.length).toBeGreaterThan(0);
  const sold = new Set(
    STATION_SHOPS.flatMap((s) => shopOffers(s)).map((o) => o.definitionId),
  );
  const free = new Set(ARMOURY_ENTRIES.flatMap((e) => e.items));
  for (const { id } of CONTRABAND_DEFINITIONS) {
    const d = inventoryDefinition(id)!;
    expect(isContraband(id)).toBe(true);
    expect(shopGoods(d)).toBeUndefined();
    expect(sold.has(id)).toBe(false);
    expect(free.has(id)).toBe(false);
    expect(CONSUMABLE_EFFECTS[id]).toEqual({ kind: "substance" });
  }
});
