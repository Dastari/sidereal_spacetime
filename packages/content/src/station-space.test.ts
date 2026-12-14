import { expect, it } from "vitest";
import {
  stationLayout,
  stationPrograms,
  type StationPart,
  type StationPlacement,
  type StationProgram,
} from "./station-layout";
import { stationSpace } from "./station-space";

const template = stationLayout("gateway", 713);
function part(
  part: StationPart,
  x = 0,
  y = 0,
  turn = 0,
  z = 0,
): StationPlacement {
  return { part, layer: "ground", x, y, turn, z };
}
function space(...pieces: StationPlacement[]) {
  return stationSpace({ ...template, width: 8, depth: 8, pieces });
}

it("counts each supported cell once, including stacked parcels and overlapping floors", () => {
  const floor = part("floor");
  const pieces = [
    part("belt"),
    part("parcel", 1, 1, 0, 0.775),
    part("parcel", 1, 1, 0, 1.43),
    floor,
    floor,
    { ...floor, layer: "gallery", z: 4 } as const,
    { ...part("stair"), layer: "roof", z: 8 } as const,
    part("rack", 4, 0),
    part("lantern", 0, 2, 0, 2.9),
  ];
  const expected = {
    ground: { totalM2: 16, clearM2: 8 },
    gallery: { totalM2: 16, clearM2: 16 },
  };
  expect(space(...pieces)).toEqual(expected);
  expect(space(...pieces.reverse())).toEqual(expected);
});

it("clips walls and rails to the floor and blocks only the footprint below the stairs", () => {
  const bay = part("floor");
  expect(
    space(bay, part("rail"), part("newel"), part("newel", 4)).ground.clearM2,
  ).toBe(14);
  expect(
    space(bay, part("floor", 4), part("window", 4, 0, 1), part("post", 4))
      .ground.clearM2,
  ).toBe(28);
  const stairs = stationSpace({
    ...template,
    width: 4,
    depth: 12,
    pieces: [
      bay,
      part("floor", 0, 4),
      part("stair"),
      { ...part("floor", 0, 8), layer: "gallery", z: 4 },
    ],
  });
  expect(stairs.ground).toEqual({ totalM2: 32, clearM2: 0 });
  expect(stairs.gallery).toEqual({ totalM2: 16, clearM2: 16 });
});

it("leaves lanes and shop entrances open while subtracting displays and centred props", () => {
  const bay = part("floor");
  expect(space(bay, part("check")).ground.clearM2).toBe(8);
  expect(
    space(
      bay,
      part("store", 4, 4, 2),
      part("case"),
      part("locker", 2),
      part("island", 1, 1),
    ).ground.clearM2,
  ).toBe(11.5);
  // A quarter-turn places the centred console along the left edge,
  // half inside the floor. An item at (2,2) spans four cells.
  expect(
    space(bay, part("console", 0, 2, 3), part("plant", 2, 2)).ground.clearM2,
  ).toBe(14);
});

it("excludes partial floor cells and cells crossed by any of the four curved walls", () => {
  // Count complete squares by row along one 8 m quadrant of the fan.
  const rows = [15, 15, 15, 15, 15, 14, 14, 13, 13, 12, 11, 10, 9, 7, 5, 0];
  const totalM2 = rows.reduce((sum, n) => sum + n, 0) / 4;
  for (const [turn, [x, y]] of [
    [0, 0],
    [8, 0],
    [8, 8],
    [0, 8],
  ].entries()) {
    const fan = part("quadrant", x, y, turn);
    expect(space(fan).ground).toEqual({ totalM2, clearM2: totalM2 });
    expect(space(part("arc", x, y, turn), fan).ground).toEqual({
      totalM2,
      clearM2: 43.75,
    });
  }
});

it.each(Object.keys(stationPrograms) as StationProgram[])(
  "preserves over 65%% clear area across all %s shell variants",
  (program) => {
    const shells = new Set<string>();
    for (let i = 0; i < 384; i++) {
      const plan = stationLayout(program, Math.imul(i, 0x9e3779b9) >>> 0);
      const west = plan.pieces.some(
        (p) =>
          p.layer === "gallery" &&
          p.part === "floor" &&
          p.x === plan.freightWidth &&
          p.y < plan.landing,
      );
      shells.add([plan.width, plan.depth, plan.freightWidth, west].join());
      const areas = stationSpace(plan);
      for (const { totalM2, clearM2 } of Object.values(areas)) {
        expect(clearM2).toBeGreaterThan(0.65 * totalM2);
        expect(clearM2).toBeLessThan(totalM2);
        expect((clearM2 * 4) % 1).toBe(0);
      }
      expect(areas.gallery.totalM2).toBeLessThan(areas.ground.totalM2);
    }
    expect(shells.size).toBe(4 * 4 * 2 * 2);
  },
);
