import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { stationFoot, stationLegs } from "./floor-feet";
import { stationFloorShade } from "./floor-shade";
import { stationRoomLayout } from "./layout";

it("measures what stands on the floor, and passes by mats and lamps", () => {
  // Corners as in a room mesh: x, up, minus y.
  const box = (x: number, y: number, low: number, high: number) =>
    [-0.5, 0.5].flatMap((u) =>
      [-0.25, 0.25].flatMap((v) =>
        [low, high].flatMap((up) => [x + u, up, -(y + v)]),
      ),
    );
  const chair = stationFoot([9, 9, 9, ...box(4, 7, 0, 1)], 3, 0)!;
  expect(chair.at).toEqual([4, 7]);
  for (const [side, reach] of [0.5, 0.25, 0.5, 0.25].entries())
    expect(chair.reach[side * 2]).toBeCloseTo(reach);
  // A round tub keeps its shade close to itself all round.
  const tub = Array.from({ length: 48 }, (_, i) => (i / 24) * Math.PI).flatMap(
      (a) => [2 * Math.cos(a), 0, 2 * Math.sin(a), 0, 1, 0],
    ),
    { points, alphas } = stationFloorShade([], [stationFoot(tub, 0, 0)!]);
  alphas.forEach((alpha, i) => {
    if (alpha)
      expect(Math.hypot(points[i * 2]!, points[i * 2 + 1]!)).toBeLessThan(2.05);
  });
  // A walkway on two legs: light comes in below it.
  const legs = [2, 6].flatMap((x) =>
    [-0.1, 0.1].flatMap((d) => [x + d, 0, -7, x + d, 3, -7]),
  );
  expect(stationLegs(legs, 0, 0).map(({ at }) => at)).toEqual([
    [2, 7],
    [6, 7],
  ]);
  expect(stationFoot(box(4, 7, 0, 0.03), 0, 0)).toBeUndefined();
  expect(stationFoot(box(4, 7, 2, 2.4), 0, 0)).toBeUndefined();
});

it("lies inside of its room, and leaves the ways out of it free", () => {
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  let shaded = 0;
  for (const { id, kind } of station.rooms.values()) {
    const layout = stationRoomLayout(station, id)!,
      { points, indices, alphas } = stationFloorShade(layout.sides, []);
    if (kind === "void") continue;
    // A fade can have clear corners, but must still shade some of the floor.
    let clear = 0;
    for (let i = 0; i < indices.length; i += 3)
      if (
        !alphas[indices[i]!] &&
        !alphas[indices[i + 1]!] &&
        !alphas[indices[i + 2]!]
      )
        clear++;
    expect(clear, id).toBe(0);
    shaded += points.length;
    const { polygon } = layout.room;
    const [x0, y0, x1, y1] = [
      Math.min(...polygon.map((p) => p[0])),
      Math.min(...polygon.map((p) => p[1])),
      Math.max(...polygon.map((p) => p[0])),
      Math.max(...polygon.map((p) => p[1])),
    ];
    for (let i = 0; i < points.length; i += 2) {
      expect(points[i], id).toBeGreaterThan(x0 - 0.01);
      expect(points[i], id).toBeLessThan(x1 + 0.01);
      expect(points[i + 1], id).toBeGreaterThan(y0 - 0.01);
      expect(points[i + 1], id).toBeLessThan(y1 + 0.01);
    }
  }
  expect(shaded).toBeGreaterThan(1000);
});
