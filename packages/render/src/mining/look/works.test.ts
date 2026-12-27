import { expect, it } from "vitest";
import { NELCYNDA_PLAN } from "@sidereal/content/station-plan";
import { NELCYNDA_FURNISH } from "@sidereal/content/station-furnish";
import { rockDistanceM } from "@sidereal/sim/station-rock";
import { compileStation, wingToStation } from "@sidereal/sim/station-structure";
import { stationContactOutline } from "@sidereal/sim/station-hull";
import { worksFields, worksPlan } from "./works";

const plan = NELCYNDA_PLAN,
  station = compileStation(plan),
  { field } = worksFields(worksPlan(plan)!),
  /** Metres to the nearest room, 0 over one. */
  fromRooms = (x: number, y: number) =>
    Math.min(
      ...plan.rooms.map(({ wing, rect: [x0, y0, x1, y1] }) => {
        const { origin, angleDeg } = plan.wings.find(({ id }) => id === wing)!,
          a = (angleDeg * Math.PI) / 180,
          [dx, dy] = [x - origin[0], y - origin[1]],
          u = dx * Math.cos(a) + dy * Math.sin(a),
          v = dy * Math.cos(a) - dx * Math.sin(a);
        return Math.hypot(
          Math.max(x0 - u, 0, u - x1),
          Math.max(y0 - v, 0, v - y1),
        );
      }),
    );

it("nobody flies through stone or into nothing: what one sees at the height of ships ends where contacts end", () => {
  const seen: string[] = [],
    missing: string[] = [];
  for (let x = -100; x <= 150; x += 2.5)
    for (let y = -95; y <= 60; y += 2.5) {
      const far = rockDistanceM(plan, [x, y]);
      if (far > 0.9 && fromRooms(x, y) > 1.5)
        for (const h of [-6, -3, 0, 3, 6])
          if (field(x, h, -y) > 0) seen.push(`${x},${y},${h}`);
      // Well inside, stone or a room is there at some height that a ship has.
      if (
        far === 0 &&
        fromRooms(x, y) > 3 &&
        ![-14, -9, -6, -3, 0].some((h) => field(x, h, -y) > 0)
      )
        missing.push(`${x},${y}`);
    }
  expect(seen).toEqual([]);
  expect(missing).toEqual([]);
});

it("leaves every way for ships free, and has parts enough for the contact step", () => {
  expect(stationContactOutline(station).parts.length).toBeLessThanOrEqual(64);
  for (const lane of plan.lanes)
    lane.points.slice(1).forEach(([bx, by], i) => {
      const [ax, ay] = lane.points[i]!;
      for (let t = 0; t <= 1; t += 0.02)
        expect(
          rockDistanceM(plan, [ax + (bx - ax) * t, ay + (by - ay) * t]),
          lane.id,
        ).toBeGreaterThan(lane.width / 2 + 5);
    });
  // Before each berth: as wide as a pad, forty metres out.
  for (const { id, wing, at, normal, kind } of plan.berths) {
    const own = plan.wings.find((w) => w.id === wing)!,
      half = kind === "pad" ? 18 : 12;
    for (let out = 1; out <= 40; out += 3)
      for (const side of [-half, 0, half])
        expect(
          rockDistanceM(
            plan,
            wingToStation(own, [
              at[0] + normal[0] * out - normal[1] * side,
              at[1] + normal[1] * out + normal[0] * side,
            ]),
          ),
          `${id} ${out} ${side}`,
        ).toBeGreaterThan(1);
  }
});

it("nothing that was bolted on stands in the way of a ship", () => {
  for (const [piece, x, y, z] of NELCYNDA_FURNISH.outside ?? [])
    if (fromRooms(x, y) > 2.5 && rockDistanceM(plan, [x, y]) > 0)
      expect(z, `${piece} at ${x},${y}`).toBeLessThan(-8);
});
