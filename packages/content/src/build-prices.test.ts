import { expect, test } from "vitest";
import {
  buildPrice,
  machineBuildPrice,
  OWNER_BUILD_PRICES,
} from "./build-prices";
import { STORE } from "./conveyor";
import type { Bill, Facility } from "./industry-core";
import { every } from "./test-every";

const pair = (bill: Bill) => [
  bill["iron-ingot"] ?? 0,
  bill["copper-cathode"] ?? 0,
];

test("the prices that the owner set on 2026-12-23", () => {
  expect(OWNER_BUILD_PRICES).toEqual({
    belt: { "iron-ingot": 1 },
    crate: { "iron-ingot": 8 },
    smelter: { "iron-ingot": 16, "copper-cathode": 4 },
    ramp: { "iron-ingot": 2 },
    junction: { "iron-ingot": 4 },
  });
  // The scale comes out where the owner did: the same, and 22 metal for 20.
  expect(buildPrice("machine", 0.47)).toEqual(OWNER_BUILD_PRICES.belt);
  const { widthM, depthM, heightM } = STORE;
  expect(buildPrice("storage", widthM * depthM * heightM)).toEqual(
    OWNER_BUILD_PRICES.crate,
  );
  expect(pair(buildPrice("machine", 10.8, true))).toEqual([18, 4]);
});

test("every machine costs what the table says", () =>
  every(
    [
      ["smelter", 16, 4],
      ["fabricator_sm", 11, 3],
      ["recycler", 14, 4],
      ["polymer_plant", 18, 5],
      ["biotech_vat", 18, 4],
      ["composite_fabricator", 19, 5],
      ["extractor", 20, 5],
      ["fabricator_md", 21, 5],
      ["chemical_refinery", 25, 6],
      ["advanced_alloy_forge", 32, 8],
      ["fabricator_lg", 62, 16],
      ["capital_forge", 67, 17],
      ["drydock", 154, 38],
    ] as const,
    (facility, iron, copper) => {
      (["sm", "md", "lg", "xl"] as const).forEach((size, i) =>
        expect(pair(machineBuildPrice(facility, size))).toEqual([
          iron * (i + 1),
          copper * (i + 1),
        ]),
      );
    },
  ));

test("walls, floors and doors as in the table", () => {
  const tile = 2.31 * 0.25;
  expect(pair(buildPrice("structure", tile))).toEqual([2, 0]);
  expect(pair(buildPrice("structure", 0.19))).toEqual([1, 0]);
  expect(pair(buildPrice("structure", 2.69))).toEqual([11, 0]);
  expect(pair(buildPrice("structure", tile, true))).toEqual([2, 1]);
  expect(pair(buildPrice("structure", 2 * tile, true))).toEqual([4, 1]);
  expect(pair(buildPrice("structure", 4 * 0.15))).toEqual([2, 0]);
});
