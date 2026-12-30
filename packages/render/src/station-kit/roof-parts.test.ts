import { expect, it } from "vitest";
import { STATION_PLANS } from "@sidereal/content/station-plan";
import { roofHeight } from "../station-docking";
import { roofUnder, stationRoofCodes } from "../station-docking/roof-codes";
import { stationPrintsBesideCodes } from "../station/roof-fields";
import { roofParts } from "./roof-parts";
import { roofTiles, type KitRoofTile } from "./roof-tiles";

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

it("lays every code in the middle of dark plates that are larger than it", () => {
  for (const plan of STATION_PLANS)
    for (const { at, width, cap, berth } of stationRoofCodes(plan)) {
      const { room, at: mid } = roofUnder(plan, at)!,
        [x0, y0, x1, y1] = room.rect,
        [w, d] = [x1 - x0, y1 - y0],
        x = mid[0] - x0,
        y = mid[1] - y0,
        plates = roofTiles(w, d, 1, false, [
          [x - width / 2, y - cap / 2, x + width / 2, y + cap / 2],
        ])
          .filter(({ id }) => id.startsWith("roof.armour.dark."))
          .map(({ id, x, y }) => ({
            x,
            y,
            size: id.match(/\d+/g)!.map(Number),
          }))
          .filter(
            (p) =>
              p.x < x + width / 2 &&
              p.x + p.size[0]! > x - width / 2 &&
              p.y < y + cap / 2 &&
              p.y + p.size[1]! > y - cap / 2,
          ),
        left = Math.min(...plates.map((p) => p.x)),
        right = Math.max(...plates.map((p) => p.x + p.size[0]!)),
        low = Math.min(...plates.map((p) => p.y)),
        high = Math.max(...plates.map((p) => p.y + p.size[1]!));
      const name = `${plan.id} ${berth.id}`;
      expect((left + right) / 2, name).toBeCloseTo(x);
      expect((low + high) / 2, name).toBeCloseTo(y);
      expect(right - left, name).toBeGreaterThan(width + 0.9);
      expect(high - low, name).toBeGreaterThan(cap + 0.9);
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

it("uses the existing deck under one-row vent groups and narrow roof remnants", () => {
  for (const width of [36, 64]) {
    const tiles = roofTiles(width, 8, 1);
    const vents = tiles.filter(({ id }) => id === "roof.vent.2");
    expect(vents.length).toBeGreaterThan(0);
    expect(tiles.filter(({ id }) => id === "roof.hatch.2")).toHaveLength(
      vents.length / 2,
    );
    expect(tiles.some(({ id }) => id.startsWith("roof.deck."))).toBe(false);
  }
  expect(roofTiles(3, 16, 1)).toEqual([]);
  expect(roofTiles(16, 3, 1)).toEqual([]);
});
