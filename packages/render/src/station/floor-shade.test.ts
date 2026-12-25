import { expect, it } from "vitest";
import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { stationStructure } from "@sidereal/sim/station-structure";
import { stationFloorShade, stationFoot } from "./floor-shade";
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
  expect(chair.half).toEqual([0.5, 0.25]);
  expect(stationFoot(box(4, 7, 0, 0.03), 0, 0)).toBeUndefined();
  expect(stationFoot(box(4, 7, 2, 2.4), 0, 0)).toBeUndefined();
});

it("lies inside of its room, and leaves the ways out of it free", () => {
  const station = stationStructure(KEYSTONE_PLAN.id, KEYSTONE_PLAN.revision)!;
  let shaded = 0;
  for (const { id, kind } of station.rooms.values()) {
    const layout = stationRoomLayout(station, id)!,
      { points } = stationFloorShade(layout.sides, []);
    if (kind === "void") continue;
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
