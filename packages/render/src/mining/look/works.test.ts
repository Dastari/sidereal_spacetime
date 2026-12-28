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

/** Where pieces touch what they stand on, metres from their middle: the feet, or the edge of the floor. */
const ring = (r: number, n = 8) =>
    Array.from({ length: n }, (_, i) => {
      const a = (2 * Math.PI * i) / n;
      return [r * Math.cos(a), r * Math.sin(a)] as const;
    }),
  square = (x: number, y: number) =>
    [
      [-x, -y],
      [x, -y],
      [x, y],
      [-x, y],
    ] as const,
  FEET: Record<string, readonly (readonly [number, number])[]> = {
    tower: square(2, 2),
    "shaft.fallen": [...square(7.4, 5.2), ...ring(9.9, 12)],
    "crusher.house": [...square(3.6, 3), [6.8, 0]],
    cabins: square(4, 2),
    dome: ring(3.2),
    silo: ring(1.8),
    rubble: square(2, 2),
    wreck: square(3, 1.5),
    flood: [[0, 0]],
    tank: square(4, 1.4),
    "pipe.8": square(3.8, 0.5),
    aerials: square(1, 1),
    tarp: square(3, 2),
  },
  /** These are let into the ground on purpose. */
  SUNK: Record<string, number> = { silo: 2.6, wreck: 1.4 };

it("what stands on the stone has it under its feet, and nothing on a roof stands in it", () => {
  const faults: string[] = [],
    onRock: string[] = [];
  for (const [id, x, y, z, turn, k] of NELCYNDA_FURNISH.outside ?? []) {
    const name = id.replace(/^outpost\./, "").replace(/^flood.*/, "flood"),
      feet = FEET[name],
      isRoof = fromRooms(x, y) === 0,
      a = (turn * Math.PI) / 180;
    // The ship beside the second pad hangs on booms.
    if (!feet || (!isRoof && rockDistanceM(plan, [x, y]) > 0)) continue;
    if (!isRoof) onRock.push(name);
    for (const [u, v] of feet) {
      const px = x + (u * Math.cos(a) - v * Math.sin(a)) * k,
        py = y + (u * Math.sin(a) + v * Math.cos(a)) * k,
        isStone = (h: number) => field(px, z + h, -py) > 0;
      if (!isRoof && !isStone(-0.6)) faults.push(`${id} ${u},${v} hangs`);
      if (isStone(isRoof ? 0.5 : (SUNK[name] ?? 1)))
        faults.push(`${id} at ${x},${y}: ${u},${v} is in the stone`);
    }
  }
  expect(faults).toEqual([]);
  expect(onRock.length).toBeGreaterThan(12);
});
