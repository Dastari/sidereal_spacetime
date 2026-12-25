/** What a recycler gives for things that nobody wants any more (#1045). */
import { expect, test } from "vitest";
import { INVENTORY_DEFINITIONS } from "./inventory";
import { manufacturingCatalog } from "./manufacturing";
import { SCRAP, SCRAP_SHARE, scrapOf } from "./recycling";

test("scrap is less than the metal in a thing, and nothing for what is no metal", () => {
  expect(scrapOf("alloy-sheet", 20)).toBeLessThanOrEqual(20 * SCRAP_SHARE);
  expect(scrapOf("wire", 10)).toBeGreaterThan(0);
  // Bars, scrap itself, ammunition and resin stay out.
  for (const id of ["iron-ingot", SCRAP, "polymer-resin", "glass"].concat(
    INVENTORY_DEFINITIONS.flatMap(({ id }) => (/ammo/.test(id) ? id : [])),
  ))
    expect([id, scrapOf(id, 1000)]).toEqual([id, 0]);
  for (const d of INVENTORY_DEFINITIONS)
    if ((d.maxStack ?? 1) === 1)
      expect(scrapOf(d.id), d.id).toBeLessThanOrEqual(Math.max(1, d.massKg));
});

test("the recycler has recipes of its own, and gives less than it takes", () => {
  const recycled = [...manufacturingCatalog().values()].flatMap(
    (p) => p.recycled ?? [],
  );
  expect(recycled.length).toBeGreaterThan(1);
  for (const { facility, inputs, output } of recycled) {
    expect(facility).toBe("recycler");
    expect(output).toBeLessThanOrEqual(inputs[SCRAP]! * SCRAP_SHARE);
  }
});
