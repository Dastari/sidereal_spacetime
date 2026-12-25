import { expect, test } from "vitest";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { itemSources } from "./item-sources";
import { pieceBill } from "./research";
import { strippedParts } from "./taking-apart";

test("taking a thing apart gives a carried material, always less than it cost to make", () => {
  let able = 0;
  for (const d of INVENTORY_DEFINITIONS) {
    const parts = strippedParts(d);
    if (!parts.length) continue;
    able++;
    const made = itemSources(d).find((s) => s.kind === "made"),
      cost: Readonly<Record<string, number>> = made?.inputs ?? pieceBill(d.id)!,
      total = Object.values(cost).reduce((a, b) => a + b, 0);
    for (const { id, units } of parts) {
      expect(units, d.id).toBeLessThanOrEqual(Math.min(cost[id]!, total / 2));
      expect(
        INVENTORY_DEFINITIONS.some((x) => x.id === id),
        id,
      ).toBe(true);
    }
  }
  expect(able).toBeGreaterThan(1000);
  // Two choices, and one keeps one of them.
  expect(strippedParts({ id: "compact-pistol", category: "weapon" })).toEqual([
    { id: "barrel", units: 1 },
    { id: "metal-frame", units: 1 },
  ]);
  // Medkits and materials are no gear, and nobody can make a legendary gun.
  for (const id of ["medkit", "alloy-sheet", "legend-hr12-bailiff"])
    expect(
      strippedParts(INVENTORY_DEFINITIONS.find((d) => d.id === id)!),
      id,
    ).toEqual([]);
});
