import { KEYSTONE_PLAN } from "@sidereal/content/station-plan";
import { STATION_JOBS } from "@sidereal/content/station-jobs";
import { CHIT_LIMIT, CREDITS_PER_CHIT } from "@sidereal/content/currencies";
import { expect, it } from "vitest";
import { worldToStation } from "./station-docking";
import {
  jobPay,
  jobReadyMicros,
  patrolRoute,
  pointCounts,
  stationMiddle,
} from "./station-jobs";
import { nearestAlong } from "./station-lanes";

const patrol = STATION_JOBS[0]!;
const rules = patrol.patrol;
const pose = { x: 40_000, y: -9_000, heading: 0.7 };
const route = (obstacles: Parameters<typeof patrolRoute>[3] = []) =>
  patrolRoute(KEYSTONE_PLAN, pose, rules, obstacles);

it("leads round the station, clear of every lane, and back", () => {
  const points = route()!;
  expect(points).toHaveLength(rules.points + 1);
  const middle = stationMiddle(KEYSTONE_PLAN);
  const flown = points
    .slice(0, -1)
    .map((p) => worldToStation(pose, [p.x, p.y]));
  const quarters = new Set<string>();
  for (const [x, y] of flown) {
    const dx = x - middle[0],
      dy = y - middle[1];
    expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(rules.ringM - 1e-6);
    quarters.add(`${dx > 0} ${dy > 0}`);
    for (const lane of KEYSTONE_PLAN.lanes)
      expect(nearestAlong(lane.points, [x, y]).distance).toBeGreaterThanOrEqual(
        rules.laneClearM,
      );
  }
  expect(quarters.size).toBe(4);
  const [x, y] = worldToStation(pose, [points.at(-1)!.x, points.at(-1)!.y]);
  expect(x).toBeCloseTo(middle[0], 6);
  expect(y).toBeCloseTo(middle[1], 6);
});
it("moves a point away from a rock, and gives none where there is no room", () => {
  const free = route()!;
  const rock = { ...free[0]!, clearM: 300 };
  const moved = route([rock])!;
  expect(moved.slice(1)).toEqual(free.slice(1));
  expect(
    Math.hypot(moved[0]!.x - rock.x, moved[0]!.y - rock.y),
  ).toBeGreaterThanOrEqual(300);
  expect(route([{ ...pose, clearM: 100_000 }])).toBeUndefined();
});
it("counts a point only near it and slowly", () => {
  const point = { x: 100, y: 100 };
  const at = (x: number, vx: number) =>
    pointCounts(rules, point, { x, y: 100, vx, vy: 0 });
  expect(at(100 + rules.reachM, rules.maxSpeedMs - 1)).toBe(true);
  expect(at(101 + rules.reachM, 0)).toBe(false);
  expect(at(100, rules.maxSpeedMs)).toBe(false);
  expect(at(100, -rules.maxSpeedMs - 1)).toBe(false);
});
it("waits from the time a patrol was taken", () => {
  expect(jobReadyMicros(patrol, 5n)).toBe(5n + BigInt(patrol.waitMs) * 1000n);
});
it("pays in credits what the wallet cannot hold in Chits, and counts it all", () => {
  const { credits, chits } = patrol.pay;
  expect(jobPay(patrol, 0n)).toEqual({
    chits: BigInt(chits),
    credits: BigInt(credits),
    earned: BigInt(chits),
  });
  expect(jobPay(patrol, BigInt(CHIT_LIMIT - 5))).toEqual({
    chits: 5n,
    credits: BigInt(credits + (chits - 5) * CREDITS_PER_CHIT),
    earned: BigInt(chits),
  });
  expect(jobPay(patrol, BigInt(CHIT_LIMIT)).chits).toBe(0n);
});
