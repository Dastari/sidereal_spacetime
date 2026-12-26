/** Cranes at work for the review pages: no server, the same trips again and again. */
import type { Crane } from "@sidereal/content/gantry";
import type { StationPlan, StationPoint } from "@sidereal/content/station-plan";
import {
  craneAtRest,
  cranePose,
  craneTimes,
  type CraneTrip,
} from "@sidereal/sim/crane";
import {
  restOf,
  type CraneCrate,
  type CraneShown,
} from "../../packages/render/src/cranes";

const PAUSE_S = 1.5;
/** Two rows of crates below a bridge, with a gap that wanders. */
function places(crane: Crane): StationPoint[] {
  if (crane.kind === "arm") {
    const [x, y] = crane.at!;
    return [
      [x + 1.6, y + 0.6],
      [x - 1.6, y + 0.6],
    ];
  }
  if (crane.kind === "jib") {
    const [x, y] = crane.at!;
    return [
      [x - 1, y + 3.1],
      [x + 2.4, y - 1.6],
      [x + 2.4, y + 0.4],
    ];
  }
  const [x0, y0, x1, y1] = crane.field!,
    out: StationPoint[] = [];
  for (let x = x0 + 2.5; x < x1 - 3; x += 1.5)
    for (const y of [y0 + 1.8, y0 + 3.3, y1 - 2]) out.push([x, y]);
  return out;
}
export function reviewCranes(plan: StationPlan, seconds: number) {
  const shown: CraneShown[] = [],
    crates: CraneCrate[] = [];
  for (const crane of plan.cranes ?? []) {
    const spots = places(crane),
      small = crane.kind === "arm" || crane.kind === "jib";
    const full = new Set(
      spots.flatMap((_, i) =>
        (small ? i === 0 : i % 5 !== 2 && i % 7 !== 3) ? [i] : [],
      ),
    );
    let rest = restOf(crane),
      t = seconds,
      turn = 0;
    if (!seconds) {
      shown.push({
        craneId: crane.id,
        phase: "on",
        pose: craneAtRest(crane, rest),
      });
    } else
      for (;;) {
        const all = [...full],
          empty = spots.flatMap((_, i) => (full.has(i) ? [] : [i])),
          from = all[(turn * 7 + 3) % all.length]!,
          to = empty[(turn * 5 + 2) % empty.length]!,
          trip: CraneTrip = {
            rest,
            from: { at: spots[from]!, z: 0 },
            to: { at: spots[to]!, z: 0 },
          },
          times = craneTimes(crane, trip);
        if (t < times.end) {
          const pose = cranePose(crane, trip, t);
          if (t >= times.held) full.delete(from);
          if (t >= times.free) full.add(to);
          shown.push({ craneId: crane.id, phase: "processing", pose });
          break;
        }
        full.delete(from);
        full.add(to);
        rest = spots[to]!;
        t -= times.end;
        turn++;
        if (t < PAUSE_S) {
          shown.push({
            craneId: crane.id,
            phase: "idle",
            pose: craneAtRest(crane, rest),
          });
          break;
        }
        t -= PAUSE_S;
      }
    if (crane.kind !== "arm")
      for (const i of full)
        crates.push({ room: crane.room, at: spots[i]!, z: 0 });
  }
  return { shown, crates };
}
