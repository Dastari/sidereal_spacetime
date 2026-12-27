import { expect, it } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { roofHeight } from "../station-docking";
import {
  stationBerthSigns,
  stationRoofCodes,
} from "../station-docking/roof-codes";
import { roofParts } from "./roof-parts";
import type { KitRoofTile } from "./roof-tiles";

const plate = (x: number, y: number): KitRoofTile => ({
  id: "roof.armour.8x4",
  x,
  y,
  z: 0,
  stretch: [1, 1, 1],
});

it("puts parts and painted edges on the plates of a roof, and none on its letters", () => {
  const tiles = [plate(2, 2), plate(10, 2), plate(18, 2)],
    letters = [10, 2, 18, 6] as const,
    { parts, stripes } = roofParts(28, 8, 3, tiles, false, [letters]);
  expect(parts.length).toBeGreaterThan(4);
  expect(stripes).toHaveLength(4);
  for (const { x, y } of parts)
    expect(x >= 10 && x < 18 && y >= 2 && y < 6).toBe(false);
});

it("writes the number beside each airlock of a small station only", () => {
  const [tumbe, keystone] = ["tumbe", "keystone"].map((id) =>
      STATION_PLANS.find((plan) => plan.id === id)!,
    ),
    signs = stationBerthSigns(tumbe!);
  expect(signs.map(({ text }) => text)).toEqual(["T1", "T2"]);
  // At the height of the roof, in a turned wing too: lower the cornice covers them.
  for (const { roofAt } of signs)
    expect(roofHeight(tumbe!, roofAt)).toBe(tumbe!.deckPitchM);
  expect(stationBerthSigns(keystone!)).toEqual([]);
});

it("keeps the code of a berth clear of a higher roof behind it", () => {
  for (const plan of STATION_PLANS)
    for (const { berth, text, at, width, cap } of stationRoofCodes(plan)) {
      const roofs = [-1, 1].flatMap((u) =>
        [-1, 1].map((v) =>
          roofHeight(plan, [
            at[0] + (u * width) / 2,
            at[1] + v * (cap / 2 + 1),
          ]),
        ),
      );
      expect(new Set(roofs).size, `${plan.id} ${berth.id} ${text}`).toBe(1);
    }
});
