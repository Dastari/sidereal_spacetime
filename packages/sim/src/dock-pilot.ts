/**
 * How the autopilot brings a ship into the berth that was granted to it. Pure: the server asks it in
 * every step (`packages/world/src/ship-dock-pilot.ts`). It only wants a velocity and a heading; the
 * ship's own thrusters do what they can. The clamps take over by their own rule (`captureProblem`).
 *
 * Everything is in the station frame. Around the station lies a rectangle that ships at its berths
 * need. The ship flies around it, stops in front of its berth, turns, and comes straight in.
 */
import type {
  StationPlan,
  StationPoint,
  StationRect,
} from "@sidereal/content/station-plan";
import { rotate, wrapAngle } from "./eva";
import type { FlightEnvelope } from "./ifcs";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import {
  CAPTURE,
  HELD_SHIP,
  berthFrame,
  dockingOffset,
  shipBerths,
  type BerthFit,
  type BerthFrame,
  type StationMotion,
} from "./station-docking";

export const DOCK_PILOT = {
  /** Fastest around the station, past a corner, and on the straight way in (m/s). */
  legMs: 40,
  cornerMs: 4,
  inMs: 6,
  /** Straight out again, once the ship is past the wall (m/s). */
  outMs: 15,
  /** How the clamps get the ship (m/s). */
  catchMs: 1.8,
  /** Share of the thrust it plans with. The rest is for correcting. */
  effort: 0.45,
  /** Clear space beyond the ship on the way around (m). */
  clearM: 5,
  /** This far beside its line the ship is still in front of its berth (m). */
  laneM: 5,
  /** The way around and the turning point stay this far outside the keep-out rectangle (m). */
  marginM: 8,
  /** Near its turning point it only slides, whatever way it looks, until it stands (m). There it
   * turns: a heavy ship drifts on while it turns, so not before (m, m/s). */
  nearM: 40,
  turnM: 10,
  turnMs: 1,
  /** From here on the ship is in line with its berth, whatever way it looks (m). */
  deepM: 20,
  /** Not nearer to the berth than this without going on (us): something is in the way. */
  patienceMicros: 40_000_000n,
} as const;
/** How exactly the ship must stand before it moves in (m, rad). A bay has walls. */
const EXACT = {
  bay: { sideM: 0.4, turnRad: 0.03 },
  open: { sideM: 2, turnRad: 0.12 },
} as const;
const exactAt = ({ kind }: BerthFit) =>
  EXACT[kind === "bay" || kind === "pad" ? "bay" : "open"];

export interface DockRun {
  fit: BerthFit;
  frame: BerthFrame;
  radiusM: number;
  around: StationRect;
  /** The turning point in front of the berth, and its distance from where the ship will stand. */
  front: StationPoint;
  frontM: number;
}
export interface DockCommand {
  stage: "around" | "front" | "in" | "out";
  vx: number;
  vy: number;
  heading: number;
  /** Where it flies to now, and all the way that is left (m). */
  to: StationPoint;
  toGoM: number;
}

const inside = ([x0, y0, x1, y1]: StationRect, [x, y]: StationPoint) =>
  x > x0 && x < x1 && y > y0 && y < y1;
/** The line from `a` to `b` enters the rectangle. Along its edge is fine. */
export function crossesRect(
  a: StationPoint,
  b: StationPoint,
  [x0, y0, x1, y1]: StationRect,
) {
  let from = 0,
    to = 1;
  for (const [p, d, lo, hi] of [
    [a[0], b[0] - a[0], x0, x1],
    [a[1], b[1] - a[1], y0, y1],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p <= lo || p >= hi) return false;
      continue;
    }
    const s = (lo - p) / d,
      t = (hi - p) / d;
    from = Math.max(from, Math.min(s, t));
    to = Math.min(to, Math.max(s, t));
  }
  return to - from > 1e-6;
}
const grown = (r: StationRect, by: number): StationRect => [
  r[0] - by,
  r[1] - by,
  r[2] + by,
  r[3] + by,
];
const length = (a: StationPoint, b: StationPoint) =>
  Math.hypot(b[0] - a[0], b[1] - a[1]);

export function dockRun(
  plan: StationPlan,
  fit: BerthFit,
  radiusM: number,
): DockRun | undefined {
  const berth = shipBerths(plan).find(({ id }) => id === fit.berthId);
  if (!berth) return;
  const corners = plan.wings.flatMap(({ bounds: b, origin, angleDeg }) =>
    [
      [b[0], b[1]],
      [b[2], b[1]],
      [b[2], b[3]],
      [b[0], b[3]],
    ].map(([x, y]) => {
      const p = rotate([x!, y!], (angleDeg * Math.PI) / 180);
      return [p[0] + origin[0], p[1] + origin[1]] as const;
    }),
  );
  const xs = corners.map(([x]) => x),
    ys = corners.map(([, y]) => y),
    around = grown(
      [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      HELD_SHIP.outM + radiusM + DOCK_PILOT.clearM,
    ),
    frame = berthFrame(plan, berth),
    { x, y } = fit.pose;
  // Straight out from the berth until everybody else's room is left behind.
  const ways = [0, 1].flatMap((i) => {
    const d = frame.out[i]!,
      p = i ? y : x;
    return Math.abs(d) < 1e-6
      ? []
      : [((d > 0 ? around[i + 2]! : around[i]!) - p) / d];
  });
  const frontM = Math.max(0, Math.min(...ways)) + DOCK_PILOT.marginM;
  return {
    ...{ fit, frame, radiusM, around, frontM },
    front: [x + frame.out[0] * frontM, y + frame.out[1] * frontM],
  };
}

/** What the thrusters can do along a direction at this heading (m/s²). */
function thrustAlong(e: FlightEnvelope, heading: number, d: StationPoint) {
  const [right, ahead] = rotate(d, -heading);
  return Math.min(
    Math.abs(ahead) < 0.02
      ? Infinity
      : (ahead > 0 ? e.forward : e.reverse) / Math.abs(ahead),
    Math.abs(right) < 0.02
      ? Infinity
      : (right > 0 ? e.right : e.left) / Math.abs(right),
    PREFAB_FLIGHT_PROFILE.maxAcceleration,
  );
}

/** As fast along `d` as the ship can still brake to `end` m/s at `distance`. */
const brakingMs = (
  e: FlightEnvelope,
  heading: number,
  d: StationPoint,
  distance: number,
  end = 0,
) =>
  Math.sqrt(
    end ** 2 +
      2 *
        DOCK_PILOT.effort *
        thrustAlong(e, heading, [-d[0], -d[1]]) *
        Math.max(0, distance),
  );
/** Back onto the line of the berth, along the wall (m/s). */
const besideMs = (
  { along }: BerthFrame,
  sideM: number,
  e: FlightEnvelope,
  heading: number,
) =>
  -Math.sign(sideM) *
  Math.min(
    1.5,
    Math.abs(sideM) * 0.35,
    brakingMs(
      e,
      heading,
      sideM > 0 ? [-along[0], -along[1]] : along,
      Math.abs(sideM),
    ),
  );
/** Middle of the ship before the wall of the berth (m). */
const beforeWallM = ({ at, out }: BerthFrame, ship: StationMotion) =>
  (ship.x - at[0]) * out[0] + (ship.y - at[1]) * out[1];

/** The corners still to pass on the shorter way round, then the turning point. */
function wayRound(run: DockRun, at: StationPoint): StationPoint[] {
  const { around, front } = run;
  if (!crossesRect(at, front, around)) return [front];
  const [x0, y0, x1, y1] = grown(around, DOCK_PILOT.marginM),
    corners: StationPoint[] = [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
  let best: StationPoint[] = [front],
    shortest = Infinity;
  for (let i = 0; i < 4; i++)
    for (const step of [1, 3]) {
      const way: StationPoint[] = [];
      for (let n = 0; n < 3; n++) {
        way.push(corners[(i + n * step) % 4]!);
        if (!crossesRect(way[n]!, front, around)) break;
      }
      const all = [at, ...way, front];
      if (all.slice(1).some((p, k) => crossesRect(all[k]!, p, around)))
        continue;
      const far = all
        .slice(1)
        .reduce((sum, p, k) => sum + length(all[k]!, p), 0);
      if (far < shortest) {
        shortest = far;
        best = [...way, front];
      }
    }
  return best;
}

export function dockCommand(
  run: DockRun,
  ship: StationMotion,
  envelope: FlightEnvelope,
  /** Another point to pass first, to go around something else. */
  leg?: StationPoint,
): DockCommand {
  const D = DOCK_PILOT,
    { fit, frame, around, front, frontM, radiusM } = run,
    at: StationPoint = [ship.x, ship.y],
    speed = Math.hypot(ship.vx, ship.vy),
    { outM, sideM, turnRad } = dockingOffset(frame, fit.pose, ship);
  const braking = (d: StationPoint, distance: number, end = 0) =>
    brakingMs(envelope, ship.heading, d, distance, end);
  if (
    Math.abs(sideM) <= D.laneM &&
    outM > -D.laneM &&
    (outM <= frontM - D.deepM ||
      (outM <= frontM + D.laneM &&
        Math.abs(turnRad) < 0.3 &&
        Math.abs(ship.vx * frame.along[0] + ship.vy * frame.along[1]) < 1.5))
  ) {
    // In front of the berth: stand exact, then straight in.
    const exact = exactAt(fit),
      ready =
        Math.abs(sideM) <= exact.sideM && Math.abs(turnRad) <= exact.turnRad,
      wallM = beforeWallM(frame, ship);
    const { out, along } = frame,
      catchM = CAPTURE[fit.kind].outM - 1;
    let inward = 0;
    if (ready)
      inward =
        outM <= 0
          ? 0
          : Math.min(
              D.inMs,
              braking([-out[0], -out[1]], outM - catchM, D.catchMs),
            );
    // Too near to the wall to turn on the spot.
    else if (Math.abs(turnRad) > 0.35 && wallM < radiusM + 2) inward = -1.5;
    const beside = besideMs(frame, sideM, envelope, ship.heading);
    return {
      stage: inward < 0 ? "out" : "in",
      vx: -out[0] * inward + along[0] * beside,
      vy: -out[1] * inward + along[1] * beside,
      heading: fit.pose.heading,
      to: [fit.pose.x, fit.pose.y],
      toGoM: Math.max(0, outM) + Math.abs(sideM),
    };
  }
  let way: StationPoint[],
    stage: DockCommand["stage"] = "around";
  if (inside(around, at)) {
    // Among the berths, but not in front of its own: straight away from the station first.
    const gaps = [
        at[0] - around[0],
        at[1] - around[1],
        around[2] - at[0],
        around[3] - at[1],
      ],
      side = gaps.indexOf(Math.min(...gaps)),
      edge: StationPoint = [...at];
    edge[side % 2] = around[side]! + (side < 2 ? -D.marginM : D.marginM);
    way = [edge, ...wayRound(run, edge)];
    stage = "out";
  } else way = wayRound(run, at);
  if (leg && stage === "around") way = [leg, ...way];
  else if (way.length === 1) stage = "front";
  const to = way[0]!,
    distance = length(at, to),
    d: StationPoint = distance
      ? [(to[0] - at[0]) / distance, (to[1] - at[1]) / distance]
      : [0, 0],
    last = way.length === 1,
    near = last && distance < D.nearM,
    turnedRad = Math.abs(wrapAngle(fit.pose.heading - ship.heading)),
    turning =
      near &&
      (turnedRad < 0.3 ||
        Math.abs(ship.omega) > 0.08 ||
        (distance < D.turnM && speed < D.turnMs)),
    // What it still drifts across its line after a corner. It brakes that off nose first.
    across = Math.abs(ship.vx * d[1] - ship.vy * d[0]),
    [, ahead] = rotate([ship.vx, ship.vy], -ship.heading),
    drifting =
      across > Math.max(1.5, 0.35 * speed) && Math.abs(ahead) > 0.7 * speed,
    heading = turning
      ? fit.pose.heading
      : // Near its goal, and among the berths, it does not swing its nose about.
        stage === "out" || drifting || near
        ? ship.heading
        : Math.atan2(-d[0], d[1]),
    off = Math.abs(wrapAngle(Math.atan2(-d[0], d[1]) - ship.heading));
  const wanted = Math.min(
    D.legMs,
    // From nose first the brakes are the reverse thrusters, whatever way it looks now.
    braking(d, distance, last || stage === "out" ? 0 : D.cornerMs),
    near ? Math.max(0.5, distance * 0.25) : Infinity,
  );
  // First turn to where it goes; a ship is slow sideways.
  const go =
    near || stage === "out"
      ? 1
      : Math.max(0, Math.min(1, (0.6 - off) / 0.4)) *
        Math.max(0, Math.min(1, 1.5 - across / 3));
  return {
    stage,
    vx: d[0] * wanted * go,
    vy: d[1] * wanted * go,
    heading,
    to,
    toGoM:
      [at, ...way]
        .slice(1)
        .reduce((sum, p, i) => sum + length([at, ...way][i]!, p), 0) + frontM,
  };
}
/** The way out: straight away from the berth, without turning, to the turning point in front of it, where
 * the ship stands clear of everybody's room. */
export function undockCommand(
  { fit, frame, front, frontM, radiusM }: DockRun,
  ship: StationMotion,
  envelope: FlightEnvelope,
) {
  const { out, along } = frame,
    { outM, sideM, turnRad } = dockingOffset(frame, fit.pose, ship),
    toGoM = frontM - outM,
    walls = beforeWallM(frame, ship) < radiusM,
    exact = exactAt(fit),
    outward =
      // Between walls it stands exact before it goes on.
      walls &&
      (Math.abs(sideM) > exact.sideM || Math.abs(turnRad) > exact.turnRad)
        ? 0
        : Math.min(
            walls ? DOCK_PILOT.inMs : DOCK_PILOT.outMs,
            brakingMs(envelope, ship.heading, out, toGoM),
          ),
    beside = besideMs(frame, sideM, envelope, ship.heading);
  return {
    clear: toGoM < DOCK_PILOT.marginM / 2,
    vx: out[0] * outward + along[0] * beside,
    vy: out[1] * outward + along[1] * beside,
    heading: fit.pose.heading,
    to: front,
  };
}
/** All four sides are needed: a berth is not hit by turning and pushing alone. */
export const canDockItself = (e: FlightEnvelope) =>
  Math.min(
    e.forward,
    e.reverse,
    e.left,
    e.right,
    e.angularPositive,
    e.angularNegative,
  ) > 0;
