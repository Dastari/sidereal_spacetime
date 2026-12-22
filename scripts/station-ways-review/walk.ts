/** The walk of the milestone clip: through a sliding door, up the Atrium stair to
 * deck 3 and down to deck 1 in the lift. No screen, so a test can walk it too. */
import { callStationLift } from "@sidereal/sim/station-lift";
import { liftOf, stationLiftInReach } from "@sidereal/sim/station-ways";
import type { StationWaysDouble } from "@sidereal/sim/station-ways-double";

type Start = [deck: number, x: number, y: number];
export const WALK_START: Start = [2, 130, 55];
export const WATCH_FROM: Start = [2, 121.5, 63.5];
const LIFT = "l1-lift-2";
/** Seconds of one step of the world. */
const TICK_S = 0.05;

type Step =
  | { go: [number, number]; speed?: number }
  | { wait: number }
  | { call: number }
  | { choose: number }
  | { landed: number };
const steps: Step[] = [
  { wait: 0.8 },
  { go: [130, 58] },
  { go: [130, 62] },
  { go: [118, 61.5] },
  { go: [118, 74] },
  { go: [113.4, 74] },
  { go: [113.4, 91.4] },
  { go: [114.2, 91.4] },
  { call: 3 },
  { go: [114.4, 92] },
  { landed: 3 },
  { wait: 0.4 },
  { go: [118.4, 92.4] },
  { wait: 0.5 },
  { choose: 1 },
  { landed: 1 },
  { wait: 0.3 },
  { go: [123, 92] },
  { go: [126, 90] },
  { wait: 1 },
];

export function callLift(
  world: StationWaysDouble,
  who: string,
  id: string,
  deck: number,
) {
  const shaft = world.ways.shafts.get(id)!,
    where = stationLiftInReach(shaft, world.people.get(who)!);
  if (!where) throw Error(`No reach to ${id}`);
  world.lifts.set(
    id,
    callStationLift(
      shaft.spec,
      liftOf(shaft, world.live),
      deck,
      where === "cabin",
      world.now,
    ),
  );
}

export function milestoneWalk(
  world: StationWaysDouble,
  who: string,
  by: { choose(lift: string, deck: number): void },
) {
  let at = 0,
    waited = 0;
  /** Where to walk in this step of the world, metres a second. */
  function next(): [number, number] | undefined {
    const step = steps[at];
    if (!step) return undefined;
    if ("wait" in step) {
      waited += TICK_S;
      if (waited >= step.wait) (at++, (waited = 0));
    } else if ("landed" in step) {
      const state = world.lifts.get(LIFT);
      if (state?.phase === "open" && state.to === step.landed) at++;
    } else if ("call" in step) {
      callLift(world, who, LIFT, step.call);
      at++;
    } else if ("choose" in step) {
      by.choose(LIFT, step.choose);
      at++;
    } else {
      const me = world.people.get(who)!,
        dx = step.go[0] - me.x,
        dy = step.go[1] - me.y,
        left = Math.hypot(dx, dy);
      if (left < 0.05) {
        at++;
        return next();
      }
      const v = Math.min(step.speed ?? 4.8, left / TICK_S);
      return [(dx / left) * v, (dy / left) * v];
    }
    return undefined;
  }
  return { next, route: () => ({ step: at, of: steps.length }) };
}

/** The second person looks on until the walker is upstairs, then goes to the lift on
 * deck 2 and sees the cabin pass. */
export function watchWalk(world: StationWaysDouble, who: string, whom: string) {
  const way: [number, number][] = [
    [122.6, 66],
    [122.6, 87.6],
  ];
  let at = 0;
  return (): [number, number] | undefined => {
    const to = way[at],
      seen = world.people.get(whom)!;
    if (!to || (!at && !(seen.deck === 3 && seen.y > 76))) return undefined;
    const me = world.people.get(who)!,
      dx = to[0] - me.x,
      dy = to[1] - me.y,
      left = Math.hypot(dx, dy);
    if (left < 0.05) {
      at++;
      return undefined;
    }
    const v = Math.min(4.8, left / TICK_S);
    return [(dx / left) * v, (dy / left) * v];
  };
}
