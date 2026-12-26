import { expect, test } from "vitest";
import { itemSources } from "./item-sources";
import { craneMaterials, gantryMaterials } from "./gantry-materials";
import { materialCredits } from "./ship-materials";
import { KEYSTONE_PLAN } from "./station-plan";

test("every gantry and crane is made of goods that somebody can make, in whole kilograms", () => {
  const bills = [
    ...KEYSTONE_PLAN.gantries!.map(gantryMaterials),
    ...KEYSTONE_PLAN.cranes!.map(craneMaterials),
  ];
  for (const bill of bills) {
    expect(materialCredits(bill)).toBeGreaterThan(0);
    for (const [id, n] of Object.entries(bill)) {
      expect(Number.isInteger(n), `${id} ${n}`).toBe(true);
      expect(itemSources({ id }).length, id).toBeGreaterThan(0);
    }
  }
});

test("a walkway that crosses another is paid once", () => {
  const cross = {
    ...{ id: "g", wing: "main", deck: 0, room: "r", heightM: 3 as const },
    stairs: [],
  };
  expect(
    gantryMaterials({
      ...cross,
      floors: [
        [0, 2, 5, 3],
        [2, 0, 3, 5],
      ],
    }),
  ).toEqual({ "metal-frame": 9 * 24, "alloy-sheet": 9 * 8 });
});
