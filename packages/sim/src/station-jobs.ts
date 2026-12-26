/** Rules of the jobs a counter hands out (#716): where a patrol goes, and what counts. */
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  jobWages,
  type PatrolRules,
  type StationJob,
} from "@sidereal/content/station-jobs";
import { CHIT_LIMIT, chitWorth } from "@sidereal/content/currencies";
import { stationToWorld, type StationPose } from "./station-docking";
import { nearestAlong } from "./station-lanes";
import { wingToStation } from "./station-structure";

/**
 * `active`: points are left to fly to. `done`: all flown, not paid yet. Then `paid` or `dropped`.
 * Paying ends the job in the same transaction, so one patrol never pays twice.
 */
export type JobState = "active" | "done" | "paid" | "dropped";
export const jobOpen = (state: string) =>
  state === "active" || state === "done";

/** Something to keep away from, and how much free space it needs around it (m). */
export interface PatrolObstacle {
  x: number;
  y: number;
  clearM: number;
}
/** The middle of the station in its own frame. */
export function stationMiddle(plan: StationPlan): StationPoint {
  const corners = plan.wings.flatMap((wing) => {
    const [x0, y0, x1, y1] = wing.bounds;
    const all: StationPoint[] = [
      [x0, y0],
      [x1, y0],
      [x0, y1],
      [x1, y1],
    ];
    return all.map((p) => wingToStation(wing, p));
  });
  const middle = (axis: 0 | 1) => {
    const all = corners.map((p) => p[axis]);
    return (Math.min(...all) + Math.max(...all)) / 2;
  };
  return [middle(0), middle(1)];
}
const TURN_DEG = [0, 10, -10, 20, -20, 30, -30, 40, -40];
const FARTHER = [1, 1.25, 1.5];
/**
 * The points of a patrol, one in each part of the ring, and last the way back. A point that would lie
 * in the way of something moves along the ring, then outwards. Undefined: no room for one of them.
 */
export function patrolRoute(
  plan: StationPlan,
  pose: StationPose,
  rules: PatrolRules,
  obstacles: readonly PatrolObstacle[],
): { x: number; y: number }[] | undefined {
  const [cx, cy] = stationMiddle(plan);
  const spots: StationPoint[] = [];
  for (const far of FARTHER)
    for (const turn of TURN_DEG) spots.push([turn, far]);
  const route: { x: number; y: number }[] = [];
  for (let i = 0; i < rules.points; i++) {
    // Off the axes: the lanes run along them.
    const middleDeg = 45 + (360 / rules.points) * i;
    let found: { x: number; y: number } | undefined;
    for (const [turn, far] of spots) {
      const a = ((middleDeg + turn) * Math.PI) / 180,
        r = rules.ringM * far;
      const p: StationPoint = [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      if (
        plan.lanes.some(
          (lane) => nearestAlong(lane.points, p).distance < rules.laneClearM,
        )
      )
        continue;
      const [x, y] = stationToWorld(pose, p);
      if (obstacles.some((o) => Math.hypot(o.x - x, o.y - y) < o.clearM))
        continue;
      found = { x, y };
      break;
    }
    if (!found) return undefined;
    route.push(found);
  }
  const [x, y] = stationToWorld(pose, [cx, cy]);
  return [...route, { x, y }];
}
/** Near enough and slow enough. */
export const pointCounts = (
  rules: Pick<PatrolRules, "reachM" | "maxSpeedMs">,
  point: { x: number; y: number },
  ship: { x: number; y: number; vx: number; vy: number },
) =>
  Math.hypot(ship.x - point.x, ship.y - point.y) <= rules.reachM &&
  Math.hypot(ship.vx, ship.vy) < rules.maxSpeedMs;

/** When the next one of this kind can be taken. Giving up does not shorten the wait. */
export const jobReadyMicros = (job: StationJob, takenMicros: bigint) =>
  takenMicros + BigInt(job.waitMs) * 1000n;

/** Chits for somebody who has some already: what goes over the limit is paid in credits. */
export function splitChits(due: bigint, has: bigint) {
  const room = BigInt(CHIT_LIMIT) - has;
  const chits = room <= 0n ? 0n : room < due ? room : due;
  return { chits, credits: (due - chits) * BigInt(chitWorth()) };
}
export function jobPay(job: StationJob, has: bigint) {
  const pay = jobWages(job),
    due = BigInt(pay.chits);
  const { chits, credits } = splitChits(due, has);
  return {
    chits,
    credits: BigInt(pay.credits) + credits,
    /** The work counts in full towards the shelves, whatever it was paid in. */
    earned: due,
  };
}
