import { expect, it } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { roofHeight } from "../station-docking";
import { stationRoofCodes } from "../station-docking/roof-codes";
import { stationPrintsBesideCodes } from "../station/roof-fields";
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

it("carries the number of every berth once, on a roof, large enough for the helm", () => {
  for (const plan of STATION_PLANS) {
    const codes = stationRoofCodes(plan),
      prints = stationPrintsBesideCodes(plan);
    for (const { id, kind } of plan.berths) {
      if (kind === "eva") continue;
      const caps = [
        ...codes.filter(({ berth }) => berth.id === id),
        ...prints.filter(
          (print) => print.kind === "berth" && print.text === id,
        ),
      ].map(({ cap }) => cap);
      expect(caps, `${plan.id} ${id}`).toHaveLength(1);
      // At the middle zoom of the helm that is some ten pixels on a small screen.
      expect(caps[0], `${plan.id} ${id}`).toBeGreaterThan(2.4);
    }
  }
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
