/** Cranes at work for the review pages: no server, their orders of the plan again and again. */
import type { StationPlan } from "@sidereal/content/station-plan";
import {
  CRANE_STORE_Z,
  craneStore,
  type CraneRun,
} from "@sidereal/sim/crane-work";
import { craneReaches, craneRest, craneTimes } from "@sidereal/sim/crane";
import {
  cranesNow,
  type CraneCrate,
  type CraneShown,
  type StationCraneRow,
} from "../../packages/render/src/cranes";

const PAUSE_S = 1.5;
/** Places for a crane that has no orders in the plan, to show how it moves. */
function shows(plan: StationPlan): [number, number][][] {
  return (plan.cranes ?? []).map((crane) => {
    if (crane.field) {
      const [x0, y0, x1, y1] = crane.field;
      return [
        [x0 + 3, y1 - 2],
        [x1 - 4, y0 + 2],
        [(x0 + x1) / 2, y1 - 2],
      ];
    }
    if (!crane.at) return [];
    const [x, y] = crane.at,
      out = crane.kind === "arm" ? 1.7 : 3.2;
    return [
      [x - out * 0.5, y + out * 0.85],
      [x + out * 0.85, y - out * 0.5],
      [x + out * 0.85, y + out * 0.4],
    ];
  });
}
/** What they do `seconds` after they were turned on. */
export function reviewCranes(
  plan: StationPlan,
  seconds: number,
): { shown: CraneShown[]; crates: CraneCrate[] } {
  const spare = shows(plan);
  const rows = (plan.cranes ?? []).map((crane, i): StationCraneRow => {
    const trips = (crane.orders ?? []).flatMap(({ from, to }) => {
      const [a, b] = [craneStore(crane, from), craneStore(crane, to)];
      return a && b && craneReaches(crane, a.at) && craneReaches(crane, b.at)
        ? [[a.at, b.at] as const]
        : [];
    });
    const places = spare[i]!;
    if (!trips.length)
      places.forEach((at, n) =>
        trips.push([at, places[(n + 1) % places.length]!]),
      );
    let rest = craneRest(crane),
      t = seconds;
    const row = (run: Partial<CraneRun>): StationCraneRow => ({
      craneId: crane.id,
      stage: "",
      restX: rest[0],
      restY: rest[1],
      fromX: rest[0],
      fromY: rest[1],
      toX: rest[0],
      toY: rest[1],
      startMicros: 0n,
      pausedMicros: 0n,
      note: "",
      on: true,
      powered: true,
      ...run,
    });
    if (!seconds || !trips.length) return row({});
    for (let n = 0; ; n++) {
      const [from, to] = trips[n % trips.length]!,
        place = (at: readonly [number, number]) => ({
          at: [at[0], at[1]] as [number, number],
          z: CRANE_STORE_Z,
        }),
        times = craneTimes(crane, { rest, from: place(from), to: place(to) });
      if (t < times.end + PAUSE_S)
        return row({
          stage:
            t < times.held
              ? "fetch"
              : t < times.free
                ? "carry"
                : t < times.end
                  ? "back"
                  : "",
          ...(t >= times.end && { restX: to[0], restY: to[1] }),
          fromX: from[0],
          fromY: from[1],
          toX: to[0],
          toY: to[1],
          startMicros: BigInt(Math.round((seconds - t) * 1e6)),
        });
      t -= times.end + PAUSE_S;
      rest = [to[0], to[1]];
    }
  });
  return cranesNow(plan, rows, BigInt(Math.round(seconds * 1e6)));
}
