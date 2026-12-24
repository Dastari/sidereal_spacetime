import type { FreeCameraPose } from "@sidereal/render";
import { screenToDeck } from "@sidereal/render/camera";

/** From one square metre of floor to the whole system. */
export const NEAREST_M = 1.5;
export const FARTHEST_M = 80_000_000;
const STEEPEST = 0.05,
  FLATTEST = 1.35;
/** Screens for each second with a key held; Shift goes four times as fast. */
const PACE = 1.1,
  FAST = 4,
  TURN = 1.6;
/** No deck of a ship or station is this high. */
const DEEP_M = 60;
/** The picture catches up in about a quarter of a second. */
const EASE = 14;

export type FlightKey =
  | "forward"
  | "back"
  | "left"
  | "right"
  | "turnLeft"
  | "turnRight"
  | "nearer"
  | "farther"
  | "fast";
type Place = { readonly x: number; readonly y: number };
const between = (low: number, value: number, high: number) =>
  Math.min(high, Math.max(low, value));

/** The free camera: where it is, where it goes, and what it keeps in view. */
export function createDeveloperFlight(
  start: FreeCameraPose,
  still: () => boolean = () => false,
) {
  const at = { ...start },
    goal = { ...start };
  const held = new Set<FlightKey>();
  let follow: (() => Place | undefined) | undefined;
  const cut = () => Object.assign(at, goal);
  /** Where the last thing was that lies far above or below the plane ships fly in. */
  let deep: Place | undefined;
  return {
    held,
    get pose(): FreeCameraPose {
      return at;
    },
    get goal(): FreeCameraPose {
      return goal;
    },
    get following() {
      return !!follow;
    },
    follow(next: (() => Place | undefined) | undefined) {
      follow = next;
    },
    /** `look` leaves out what should stay as it is. */
    goTo(look: Partial<FreeCameraPose>) {
      follow = undefined;
      Object.assign(goal, look);
      deep = Math.abs(goal.z) > DEEP_M ? { x: goal.x, y: goal.y } : undefined;
      goal.halfExtent = between(NEAREST_M, goal.halfExtent, FARTHEST_M);
      // Farther than a few screens there is nothing to see on the way.
      if (
        still() ||
        Math.hypot(goal.x - at.x, goal.y - at.y) >
          6 * Math.max(at.halfExtent, goal.halfExtent)
      )
        cut();
    },
    /** Grabs the ground: `from` moves to where `to` is. */
    drag(from: Place, to: Place) {
      follow = undefined;
      goal.x += from.x - to.x;
      goal.y += from.y - to.y;
      Object.assign(at, { x: goal.x, y: goal.y });
    },
    turn(alpha: number, beta: number) {
      goal.alpha += alpha;
      goal.beta = between(STEEPEST, goal.beta + beta, FLATTEST);
      Object.assign(at, { alpha: goal.alpha, beta: goal.beta });
    },
    /** Towards the place under the pointer, so it stays under the pointer. */
    zoom(factor: number, towards?: Place) {
      const next = between(NEAREST_M, goal.halfExtent * factor, FARTHEST_M),
        share = 1 - next / goal.halfExtent;
      if (towards && !follow) {
        goal.x += (towards.x - goal.x) * share;
        goal.y += (towards.y - goal.y) * share;
      }
      goal.halfExtent = next;
    },
    step(seconds: number): FreeCameraPose {
      const has = (key: FlightKey) => (held.has(key) ? 1 : 0),
        quick = held.has("fast") ? FAST : 1;
      const turn = has("turnLeft") - has("turnRight");
      if (turn) goal.alpha += turn * TURN * seconds;
      const zoom = has("farther") - has("nearer");
      if (zoom)
        goal.halfExtent = between(
          NEAREST_M,
          goal.halfExtent * Math.exp(zoom * quick * seconds),
          FARTHEST_M,
        );
      const across = has("right") - has("left"),
        ahead = has("forward") - has("back");
      if (across || ahead) {
        follow = undefined;
        const { dx, dy } = screenToDeck(across, ahead, goal.alpha, 0),
          way = PACE * quick * goal.halfExtent * seconds;
        goal.x += dx * way;
        goal.y += dy * way;
      }
      // A planet lies deep below. Away from it the camera looks at ships again.
      if (
        deep &&
        !follow &&
        Math.hypot(goal.x - deep.x, goal.y - deep.y) > 2.5 * goal.halfExtent
      ) {
        deep = undefined;
        goal.z = 0;
      }
      const kept = follow?.();
      if (kept) {
        // The thing moves; only the way to it is eased.
        at.x += kept.x - goal.x;
        at.y += kept.y - goal.y;
        Object.assign(goal, { x: kept.x, y: kept.y });
      }
      const share = still() ? 1 : -Math.expm1(-EASE * seconds);
      for (const axis of ["x", "y", "z", "alpha", "beta"] as const)
        at[axis] += (goal[axis] - at[axis]) * share;
      // Zoom in equal steps for the eye, whether near or far.
      at.halfExtent *= (goal.halfExtent / at.halfExtent) ** share;
      return at;
    },
  };
}
export type DeveloperFlight = ReturnType<typeof createDeveloperFlight>;
