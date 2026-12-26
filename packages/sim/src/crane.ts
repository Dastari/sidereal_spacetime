/** Cranes: how one carries a crate from place to place. The server only says when a trip began and which places it
 * joins; server and client work out the same moment from the same clock. Metres of the wing, heights over the
 * floor of the room. */
import {
  CRANE_RAIL_M,
  HOLD_CRANE,
  JIB_REACH_M,
  type Crane,
} from "@sidereal/content/gantry";
import {
  cargoContainerSpec,
  cargoFootprintForRotation,
} from "./cargo-containers";
import type { StationPoint } from "@sidereal/content/station-plan";

/** A crate as cranes carry it: its frame is the same for all of them. */
export const CRANE_CRATE_M = { wide: 1, high: 0.85 } as const;
export type CranePhase = "off" | "on" | "idle" | "processing" | "error";
export interface CranePlace {
  at: StationPoint;
  /** Underside of the crate. */
  z: number;
}
export interface CraneTrip {
  /** Where the hook hangs when it begins. */
  rest: StationPoint;
  /** Freight on a ship can be shorter or taller than a factory crate. */
  high?: number;
  from: CranePlace;
  to: CranePlace;
}
/** How fast it travels, lifts and turns, and how hard it starts, m/s and s. */
const TRAVEL = 2.4,
  LIFT = 1.1,
  EASE_S = 0.7,
  GRIP_S = 0.7,
  /** Underside of a carried crate: over the heads of people on the floor. */
  CARRY_Z = 2.0,
  SWING_M = 0.28,
  SETTLE_S = 1.1,
  SWING_RATE = 2.6;
/** The hook of a bridge at rest; a jib is lower. */
export const craneHookTop = (crane: Pick<Crane, "kind">) =>
  (crane.kind === "bridge" ? CRANE_RAIL_M : 3.1) - 0.45;

/** Time for a way with a soft start and end. */
const lasts = (metres: number, speed: number) =>
  metres > 1e-6 ? metres / speed + EASE_S : 0;
/** Share of the way after `t` of `total` seconds. */
function eased(t: number, total: number) {
  if (total <= 0) return 1;
  const e = Math.min(EASE_S, total / 2),
    speed = 1 / (total - e);
  if (t <= 0) return 0;
  if (t >= total) return 1;
  if (t < e) return (speed * t * t) / (2 * e);
  if (t > total - e) return 1 - (speed * (total - t) ** 2) / (2 * e);
  return speed * (t - e / 2);
}
const gap = (a: StationPoint, b: StationPoint) =>
  Math.hypot(a[0] - b[0], a[1] - b[1]);

export interface CraneTimes {
  /** Seconds from the start: over the crate, down at it, held, up, over the place, down, let go, up again. */
  over: number;
  down: number;
  held: number;
  up: number;
  there: number;
  lowered: number;
  free: number;
  end: number;
}
/** `top`: height of the hook when it travels empty. */
export function craneTimes(crane: Crane, trip: CraneTrip): CraneTimes {
  const top = craneHookTop(crane),
    high = trip.high ?? CRANE_CRATE_M.high,
    { rest, from, to } = trip,
    over = lasts(gap(rest, from.at), TRAVEL),
    down = over + lasts(top - from.z - high, LIFT),
    held = down + GRIP_S,
    up = held + lasts(Math.max(0, CARRY_Z - from.z), LIFT),
    there = up + lasts(gap(from.at, to.at), TRAVEL),
    lowered = there + lasts(Math.max(0, CARRY_Z - to.z), LIFT),
    free = lowered + GRIP_S,
    end = free + lasts(top - to.z - high, LIFT);
  return { over, down, held, up, there, lowered, free, end };
}
export interface CranePose {
  /** Middle of the hook. */
  at: StationPoint;
  /** Top of the crate that it holds, or would hold. */
  hookM: number;
  holds: boolean;
  /** How far the load hangs off, m. */
  swing: StationPoint;
  /** Something moves. */
  moving: boolean;
}
/** Where a crane waits that nobody has used. */
export function craneRest(crane: Crane): StationPoint {
  if (crane.kind === "jib") return [crane.at![0] + 2.4, crane.at![1]];
  if (crane.kind === "arm") return [crane.at![0] + 1.2, crane.at![1]];
  const [x0, y0, x1, y1] = crane.field!;
  return crane.along === "y"
    ? [(x0 + x1) / 2, y0 + 1.5]
    : [x0 + 1.5, (y0 + y1) / 2];
}
export const craneAtRest = (crane: Crane, at: StationPoint): CranePose => ({
  at: [...at],
  hookM: craneHookTop(crane),
  holds: false,
  swing: [0, 0],
  moving: false,
});
/** The crane `t` seconds after its trip began. */
export function cranePose(crane: Crane, trip: CraneTrip, t: number): CranePose {
  const { over, down, held, up, there, lowered, free, end } = craneTimes(
      crane,
      trip,
    ),
    top = craneHookTop(crane),
    high = trip.high ?? CRANE_CRATE_M.high,
    { rest, from, to } = trip,
    mix = (a: number, b: number, k: number) => a + (b - a) * k,
    along = (a: StationPoint, b: StationPoint, k: number): StationPoint => [
      mix(a[0], b[0], k),
      mix(a[1], b[1], k),
    ];
  const at =
    t < over
      ? along(rest, from.at, eased(t, over))
      : t < up
        ? along(from.at, from.at, 0)
        : along(from.at, to.at, eased(t - up, there - up));
  const [low, carry] = [from.z + high, CARRY_Z + high];
  const hookM =
    t < over
      ? top
      : t < down
        ? mix(top, low, eased(t - over, down - over))
        : t < held
          ? low
          : t < up
            ? mix(low, carry, eased(t - held, up - held))
            : t < there
              ? carry
              : t < lowered
                ? mix(carry, to.z + high, eased(t - there, lowered - there))
                : t < free
                  ? to.z + high
                  : mix(to.z + high, top, eased(t - free, end - free));
  return {
    at,
    hookM,
    holds: t >= held && t < free,
    swing: swingAt(t, [
      { from: rest, to: from.at, start: 0, end: over },
      { from: from.at, to: to.at, start: up, end: there },
    ]),
    moving: t > 0 && t < end,
  };
}
/** The load lags behind at the start, runs ahead at the stop, then swings out. */
function swingAt(
  t: number,
  ways: readonly {
    from: StationPoint;
    to: StationPoint;
    start: number;
    end: number;
  }[],
): StationPoint {
  const out: StationPoint = [0, 0];
  for (const { from, to, start, end } of ways) {
    const long = gap(from, to),
      u = t - start,
      total = end - start;
    if (long < 1e-6 || u <= 0) continue;
    const most = SWING_M * Math.min(1, long / 4);
    const off =
      u < total
        ? -most * Math.sin((2 * Math.PI * u) / total) * 0.8
        : most *
          Math.exp((total - u) / SETTLE_S) *
          Math.sin(SWING_RATE * (u - total));
    out[0] += (off * (to[0] - from[0])) / long;
    out[1] += (off * (to[1] - from[1])) / long;
  }
  return out;
}

/** The angle of a jib and how far out its trolley is. */
export function jibOf(column: StationPoint, hook: StationPoint) {
  const [dx, dy] = [hook[0] - column[0], hook[1] - column[1]];
  return {
    turn: Math.atan2(dy, dx),
    outM: Math.max(0.8, Math.min(JIB_REACH_M, Math.hypot(dx, dy))),
  };
}
/** The same stops for the order picker, its floor outline and the hook. */
export function craneReach(crane: Crane) {
  if (crane.kind === "jib" || crane.kind === "arm")
    return {
      center: crane.at!,
      inner: 0.8,
      outer: crane.kind === "jib" ? JIB_REACH_M : 2.2,
    };
  const [x0, y0, x1, y1] = crane.field!,
    [dx, dy] = crane.along === "y" ? [0.9, 1] : [1, 0.9];
  return { x0: x0 + dx, y0: y0 + dy, x1: x1 - dx, y1: y1 - dy };
}
/** Can the hook of this crane hang over a point? */
export function craneReaches(crane: Crane, [x, y]: StationPoint) {
  const r = craneReach(crane);
  if (r.center) {
    const away = gap(r.center, [x, y]);
    return away >= r.inner && away <= r.outer;
  }
  return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
}
/** A robot arm of two links whose hand hangs down over a point: turn, and the angles of the lower and upper link
 * over the horizontal. */
export const ARM_M = { shoulder: 0.92, lower: 1.2, upper: 1.1 } as const;
export function armOf(out: number, handM: number) {
  const { shoulder, lower: a, upper: b } = ARM_M,
    h = handM - shoulder,
    d = Math.max(0.35, Math.min(a + b - 0.02, Math.hypot(out, h))),
    lift = Math.atan2(h, out),
    bend = Math.acos(
      Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d))),
    ),
    lower = lift + bend,
    elbow: StationPoint = [Math.cos(lower) * a, Math.sin(lower) * a],
    end: StationPoint = [Math.cos(lift) * d, Math.sin(lift) * d];
  return { lower, upper: Math.atan2(end[1] - elbow[1], end[0] - elbow[0]) };
}

interface HoldPlace {
  deckId: string;
  x: number;
  y: number;
  quarterTurns: number;
  baseZM?: number;
}
/** A straight lift between two places under the runways. No transfer between
 * rooms, turning a crate in mid-air or reaching through the stack. */
export function holdLift(size: string, from: HoldPlace, to: HoldPlace) {
  const spec = cargoContainerSpec(size);
  if (
    !spec ||
    spec.mountKind !== "floor" ||
    spec.heightM > 1 ||
    from.deckId !== to.deckId ||
    from.quarterTurns !== to.quarterTurns ||
    (from.x === to.x && from.y === to.y)
  )
    return;
  const foot = cargoFootprintForRotation(spec, from.quarterTurns);
  if (!foot) return;
  const [x0, y0, x1, y1] = HOLD_CRANE.field!;
  const place = ({ x, y, baseZM = 0 }: HoldPlace): CranePlace | undefined =>
    x >= x0 &&
    y >= y0 &&
    x + foot.width <= x1 &&
    y + foot.height <= y1 &&
    baseZM + spec.heightM <= 2
      ? { at: [x + foot.width / 2, y + foot.height / 2], z: baseZM }
      : undefined;
  const a = place(from),
    b = place(to);
  if (a && b) return { from: a, to: b, high: spec.heightM };
}

/** Ship bridge returns to its parking bay between orders. */
export function holdTrip(
  size: string,
  from: HoldPlace,
  to: { x: number; y: number; baseM: number },
) {
  const lift = holdLift(size, from, {
    ...from,
    x: to.x,
    y: to.y,
    baseZM: to.baseM,
  });
  if (lift) return { ...lift, rest: craneRest(HOLD_CRANE) };
}

/** Clock shared by the authoritative safety check and the moving bridge.
 * After release the empty hook travels back to its parking bay. */
export function holdMotion(trip: CraneTrip, seconds: number) {
  const { end, held, free } = craneTimes(HOLD_CRANE, trip);
  const pose = cranePose(HOLD_CRANE, trip, seconds);
  const home = lasts(gap(trip.to.at, trip.rest), TRAVEL);
  if (seconds >= end) {
    const t = eased(seconds - end, home);
    pose.at = [
      trip.to.at[0] + (trip.rest[0] - trip.to.at[0]) * t,
      trip.to.at[1] + (trip.rest[1] - trip.to.at[1]) * t,
    ];
    pose.moving = seconds < end + home;
  }
  const load = pose.holds
    ? {
        at: [pose.at[0] + pose.swing[0], pose.at[1] + pose.swing[1]],
        z: pose.hookM - (trip.high ?? CRANE_CRATE_M.high),
      }
    : seconds < held
      ? trip.from
      : trip.to;
  return { pose, load, released: seconds >= free, done: seconds >= end + home };
}
