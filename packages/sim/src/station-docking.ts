/**
 * Pure rules for docking a ship at a station (issue #490): which berth fits, where the ship stands
 * when it is held, when the clamps take over, and what the pilot should do next.
 *
 * Station frame: metres, +X east and +Y north as in the station plan. A ship pose in that frame uses
 * the same heading as `@sidereal/sim/eva` (`forward = (-sin h, cos h)`).
 */
import {
  berthOpensToSpace,
  type StationBerth,
  type StationPlan,
  type StationPoint,
  type StationRect,
} from "@sidereal/content/station-plan";
import {
  STATION_ARM_HALF_M,
  STATION_ARM_HEAD_M,
} from "@sidereal/content/station-services";
import { LANDING_PAD, landsOnPads } from "@sidereal/content/landing-pads";
import { segmentDistance } from "./cargo-carrier-collision";
import type { EvaEntry, EvaShipModel } from "./eva";
import { rotate, wrapAngle } from "./eva";
import { PAD, padRect } from "./station-pad";

export const STATION_DOCKING = {
  /** A pilot may ask for a berth within this distance of the station (m). */
  requestRangeM: 1500,
  /** A reserved berth is given up after this long, unless the ship is close to it (us). */
  reservationMicros: 300_000_000n,
  /** Close enough to its berth that the reservation keeps running (m). */
  reservationKeepM: 90,
  /** ... but never longer than this in all: nobody idles in front of a berth others want (us). */
  reservationMaxMicros: 600_000_000n,
  /** A pilot who is gone (offline, or off the ship) keeps a reservation or a place in the queue this long (us). */
  absentMicros: 30_000_000n,
  /** Ships waiting for a berth at one station. */
  holdLimit: 16,
  /** Outer armour in kit-r001/docks.glb. Both levels of detail fit within
   * 6.530 m of a gun centre, 3.744 m of a pylon and 1.564 m of a strut axis. The EVA
   * and shot colliders are smaller than the visible fittings. */
  gunPlatformM: Math.max(STATION_ARM_HEAD_M, 6.6),
  pylonPlatformM: 3.8,
  strutHalfM: Math.max(STATION_ARM_HALF_M, 1.6),
  /** Clear space kept between ships at neighbouring berths, per ship (m). */
  slotClearanceM: 1,
  /** The collar slides along the wall by at most this much to keep a ship in its own slot (m). */
  collarShiftM: 5,
  /** Length of an extended collar, wall to ship door (m). */
  collarMinM: 6,
  collarMaxM: 12,
  /** Clear space between the widest part of the ship and the wall (m). */
  wallClearanceM: 3.5,
  /** Fixed vestibule at the wall: depth, and half width beyond the slide (m). */
  porchDepthM: 3,
  porchHalfM: 2,
  /** Half width of the walkway through the collar (m). */
  tubeHalfM: 1.25,
  /** A ship at a cargo bay waits this far from the mouth, measured at its widest part (m). */
  cargoGapM: 5,
  /** The clamps hold the ship still, then the collar needs this long to extend or retract (s). */
  collarSeconds: 2.5,
  /** How a landing pad moves with its ship. */
  pad: PAD,
  /** Clamped motion: average speed and time limits (m/s, s). */
  clampSpeedMs: 2,
  clampMinSeconds: 2,
  clampMaxSeconds: 12,
  /** Leaving a collar: how far and how long the clamps push the ship out (m, s). */
  pushM: 14,
  pushSeconds: 7,
  /** A leaving ship has cleared its berth beyond this distance from where it stood (m). */
  clearedM: 60,
} as const;

/** When the clamps may take a ship, measured from where it will stand. */
export interface CaptureBox {
  /** Farthest distance away from the station (m). */
  outM: number;
  /** Farthest distance too close to it (m). */
  inM: number;
  /** Farthest distance to either side (m). */
  sideM: number;
  headingRad: number;
  speedMs: number;
  spinRadS: number;
}
const deg = Math.PI / 180;
/** A ship at a collar has room to turn, so the clamps finish that for the pilot. */
export const CAPTURE: Record<DockKind, CaptureBox> = {
  collar: {
    outM: 18,
    inM: 2,
    sideM: 8,
    headingRad: 60 * deg,
    speedMs: 4,
    spinRadS: 0.5,
  },
  gate: {
    outM: 24,
    inM: 2,
    sideM: 12,
    headingRad: 35 * deg,
    speedMs: 4,
    spinRadS: 0.25,
  },
  // Over the pad there is room to turn; the station does the rest.
  pad: {
    outM: 8,
    inM: 4,
    sideM: 4,
    headingRad: 25 * deg,
    speedMs: 4,
    spinRadS: 0.3,
  },
  // The station's beams steady a ship that stops in front of the bay.
  cargo: {
    outM: 8,
    inM: 2,
    sideM: 10,
    headingRad: 35 * deg,
    speedMs: 3,
    spinRadS: 0.25,
  },
};

export type ShipClass = StationBerth["maxClass"] | "XS";
const CLASS_RANK: Record<ShipClass, number> = {
  XS: -1,
  S: 0,
  M: 1,
  L: 2,
  XL: 3,
};
export type DockKind = "collar" | "gate" | "cargo" | "pad";

export interface StationPose {
  x: number;
  y: number;
  heading: number;
}
export interface StationMotion extends StationPose {
  vx: number;
  vy: number;
  omega: number;
}
/** What docking needs to know about a ship. */
export interface ShipDockProfile {
  shipClass: ShipClass;
  /** Hull outline points in the ship frame. */
  hull: readonly StationPoint[];
  /** The ends of engines, guns and all else that stands out from the hull. */
  outside?: readonly StationPoint[];
  airlocks: readonly Pick<EvaEntry, "id" | "hatch" | "normal">[];
  /** Doors large enough for crates. Only a cargo bay asks for one. */
  cargoDoors?: ShipDockProfile["airlocks"];
}
/** Only the doors that the ship's own controls can open. */
export const withWorkingDoors = (
  ship: ShipDockProfile,
  works: (doorId: string) => boolean,
): ShipDockProfile => ({
  ...ship,
  airlocks: ship.airlocks.filter(({ id }) => works(id)),
  cargoDoors: ship.cargoDoors?.filter(({ id }) => works(id)),
});
export function shipDockProfile(
  model: Pick<EvaShipModel, "hull" | "entries" | "engines" | "outside">,
  shipClass: ShipClass,
): ShipDockProfile {
  return {
    shipClass,
    hull: model.hull.flatMap((part) => part.outline.outer),
    outside: [
      ...(model.outside ?? []),
      ...(model.engines ?? []).flatMap(({ at, lengthM, halfWidthM }) =>
        [-1, 1].map((side): StationPoint => [
          at[0] + side * halfWidthM,
          at[1] - lengthM,
        ]),
      ),
    ],
    airlocks: model.entries.filter((entry) => entry.airlock),
    cargoDoors: model.entries.filter((entry) => !entry.airlock),
  };
}

// ------------------------------------------------------------------ frames

const dot = (a: readonly number[], b: readonly number[]) =>
  a[0]! * b[0]! + a[1]! * b[1]!;
const round = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

export const stationToWorld = (
  station: StationPose,
  p: readonly [number, number],
): StationPoint => {
  const [x, y] = rotate(p, station.heading);
  return [station.x + x, station.y + y];
};
export const worldToStation = (
  station: StationPose,
  p: readonly [number, number],
): StationPoint =>
  rotate([p[0] - station.x, p[1] - station.y], -station.heading);

/** A ship's world motion seen from a station at rest. */
export function motionInStation(
  station: StationPose,
  ship: StationMotion,
): StationMotion {
  const [x, y] = worldToStation(station, [ship.x, ship.y]);
  const [vx, vy] = rotate([ship.vx, ship.vy], -station.heading);
  return {
    x,
    y,
    vx,
    vy,
    heading: wrapAngle(ship.heading - station.heading),
    omega: ship.omega,
  };
}
export function motionInWorld(
  station: StationPose,
  ship: StationMotion,
): StationMotion {
  const [x, y] = stationToWorld(station, [ship.x, ship.y]);
  const [vx, vy] = rotate([ship.vx, ship.vy], station.heading);
  return {
    x,
    y,
    vx,
    vy,
    heading: wrapAngle(ship.heading + station.heading),
    omega: ship.omega,
  };
}

/** A berth in the station frame: its wall point, the way out and the way along the wall. */
export interface BerthFrame {
  at: StationPoint;
  out: StationPoint;
  along: StationPoint;
}
export function berthFrame(plan: StationPlan, berth: StationBerth): BerthFrame {
  const wing = plan.wings.find(({ id }) => id === berth.wing);
  if (!wing) throw Error(`Berth ${berth.id} is on a missing wing`);
  const turn = wing.angleDeg * deg;
  const at = rotate(berth.at, turn);
  const out = rotate(berth.normal, turn);
  return {
    at: [round(at[0] + wing.origin[0]), round(at[1] + wing.origin[1])],
    out: [round(out[0]), round(out[1])],
    along: [round(out[1]), round(-out[0])],
  };
}
/** Is this point (station frame) in the bay of this landing pad? There a ship is over its pad,
 * however far beside the mark. */
export function inPadBay(
  plan: Pick<StationPlan, "wings" | "rooms">,
  berth: StationBerth,
  at: StationPoint,
) {
  const wing = plan.wings.find(({ id }) => id === berth.wing),
    rect = plan.rooms.find(({ id }) => id === berth.room)?.rect;
  if (berth.kind !== "pad" || !wing || !rect) return false;
  const [x, y] = rotate(
    [at[0] - wing.origin[0], at[1] - wing.origin[1]],
    -wing.angleDeg * deg,
  );
  return x > rect[0] && x < rect[2] && y > rect[1] && y < rect[3];
}
const from = (f: BerthFrame, along: number, out: number): StationPoint => [
  round(f.at[0] + f.along[0] * along + f.out[0] * out),
  round(f.at[1] + f.along[1] * along + f.out[1] * out),
];

// ------------------------------------------------------------------ which berth fits

export interface BerthFit {
  berthId: string;
  kind: DockKind;
  /** The ship's own door that is used: an airlock, at a cargo bay the cargo door. */
  entryId: string;
  /** Where the held ship stands, in the station frame. */
  pose: StationPose;
  /** Collar length and slide along the wall (m). Zero where there is no collar. */
  collarM: number;
  shiftM: number;
}
export type BerthRefusal =
  | "no-such-berth"
  | "too-big"
  | "collars-only"
  | "kept-for-large"
  | "no-airlock"
  | "no-cargo-door"
  | "no-room";
export type BerthFitResult =
  { ok: true; fit: BerthFit } | { ok: false; code: BerthRefusal };

export const BERTH_REFUSAL_TEXT: Record<BerthRefusal, string> = {
  "no-such-berth": "No such berth",
  "too-big": "Too small for your ship",
  "collars-only": "Your ship is too large for a landing pad",
  "kept-for-large": "Kept for large ships",
  "no-airlock": "Your ship has no airlock",
  "no-cargo-door":
    "Your ship has no working cargo door. Dock at a collar and move crates by hand",
  "no-room": "Your ship does not fit",
};

/** Berths a ship can be sent to. People in suits use the others. */
export const shipBerths = (plan: StationPlan) =>
  plan.berths.filter(
    (b): b is StationBerth & { kind: DockKind } => b.kind !== "eva",
  );

/** Berths that one ship fills together: the gates of one liner hall. */
export function berthGroup(plan: StationPlan, berthId: string): string[] {
  const berth = plan.berths.find(({ id }) => id === berthId);
  if (berth?.kind !== "gate") return [berthId];
  return plan.berths
    .filter(({ kind, room }) => kind === "gate" && room === berth.room)
    .map(({ id }) => id);
}

/** Half the wall a ship may cover at this berth, so that it never reaches the next one. */
function slotHalf(plan: StationPlan, berth: StationBerth) {
  const own = berthFrame(plan, berth);
  const group = new Set(berthGroup(plan, berth.id));
  let half = Infinity;
  for (const other of shipBerths(plan)) {
    if (group.has(other.id) || berthOpensToSpace(other.kind)) continue;
    const f = berthFrame(plan, other);
    if (dot(f.out, own.out) < 0.99) continue;
    const d: StationPoint = [f.at[0] - own.at[0], f.at[1] - own.at[1]];
    if (Math.abs(dot(d, own.out)) > 20) continue;
    half = Math.min(half, Math.abs(dot(d, own.along)) / 2);
  }
  return half - STATION_DOCKING.slotClearanceM;
}

export function fitBerth(
  plan: StationPlan,
  berthId: string,
  ship: ShipDockProfile,
): BerthFitResult {
  const berth = shipBerths(plan).find(({ id }) => id === berthId);
  if (!berth) return { ok: false, code: "no-such-berth" };
  const size = CLASS_RANK[ship.shipClass],
    max = CLASS_RANK[berth.maxClass];
  if (berth.kind === "pad" && !landsOnPads(ship.shipClass))
    return { ok: false, code: "collars-only" };
  if (size > max) return { ok: false, code: "too-big" };
  if (berth.kind === "cargo")
    return checkFixedApproach(plan, berth, ship, fitCargo(plan, berth, ship));
  // One small ship must never take the only place a large one can use. A pad is free again at once.
  if (berth.kind !== "pad" && max >= CLASS_RANK.L && size < CLASS_RANK.L)
    return { ok: false, code: "kept-for-large" };
  if (!ship.airlocks.length || !ship.hull.length)
    return { ok: false, code: "no-airlock" };
  const f = berthFrame(plan, berth);
  return berth.kind === "pad"
    ? checkFixedApproach(plan, berth, ship, fitPad(plan, berth, f, ship))
    : fitCollar(plan, berth, f, ship);
}

/** A pad or a cargo bay has one fixed target, with no sliding collar. */
function checkFixedApproach(
  plan: StationPlan,
  berth: StationBerth,
  ship: ShipDockProfile,
  result: BerthFitResult,
): BerthFitResult {
  if (!result.ok || !plan.outside?.some((item) => item.mount)) return result;
  const f = berthFrame(plan, berth),
    pose = result.fit.pose;
  const points = [...ship.hull, ...(ship.outside ?? [])].map(
    (p): StationPoint => {
      const q = rotate(p, pose.heading);
      return [dot(q, f.along), dot(q, f.out)];
    },
  );
  return clearApproach(plan, { ...f, at: [pose.x, pose.y] }, points, 0, 0, 0, 0)
    ? result
    : { ok: false, code: "no-room" };
}

/** In the berth frame, an arm blocks a strip of possible door positions. Project the
 * whole ship (including spaces between outline points) against the platform and
 * strut. Only use separating directions that stay clear as the ship moves out:
 * the same gap then holds throughout a straight approach and push-off. */
function clearApproach(
  plan: StationPlan,
  f: BerthFrame,
  points: readonly StationPoint[],
  minShift: number,
  maxShift: number,
  minOut: number,
  maxOut: number,
) {
  if (minShift > maxShift || minOut > maxOut) return;
  const nearest = Math.max(minShift, Math.min(maxShift, 0));
  const candidates = [nearest];
  // Each solid needs at least one separating line: along * shift + out * extension >= gap.
  const solids: { along: number; out: number; gap: number }[][] = [];
  const local = (p: StationPoint): StationPoint => {
    const d: StationPoint = [p[0] - f.at[0], p[1] - f.at[1]];
    return [dot(d, f.along), dot(d, f.out)];
  };
  function avoid(a: StationPoint, b: StationPoint, radius: number) {
    const axes: StationPoint[] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [1, 1],
      [-1, 1],
    ];
    // The normal of a sloping strut also separates a tapered stern from the arm.
    if (a[0] !== b[0]) {
      const sign = Math.sign(b[0] - a[0]);
      axes.push([(a[1] - b[1]) * sign, (b[0] - a[0]) * sign]);
    }
    const lines = [];
    for (const axis of axes) {
      const [along, out] = axis;
      let edge = Infinity;
      for (const p of points) edge = Math.min(edge, dot(p, axis));
      const gap =
        Math.max(dot(a, axis), dot(b, axis)) -
        edge +
        (radius + STATION_DOCKING.slotClearanceM) * Math.hypot(along, out);
      if (along * (along > 0 ? minShift : maxShift) + out * minOut >= gap)
        return;
      lines.push({ along, out, gap });
    }
    solids.push(lines);
    // At full extension the nearest safe shift is either the original
    // shift or the boundary of one of these blocked intervals.
    for (const { along, out, gap } of lines) {
      if (!along) continue;
      const shift = (gap - out * maxOut) / along;
      if (shift >= minShift && shift <= maxShift) candidates.push(shift);
    }
  }
  for (const item of plan.outside ?? []) {
    if (!item.mount) continue; // Roof guns and traffic markers do not stand in space.
    const at = local(item.at);
    if (item.kind === "turret") avoid(at, at, STATION_DOCKING.gunPlatformM);
    if (item.kind === "shield-pylon")
      avoid(at, at, STATION_DOCKING.pylonPlatformM);
    avoid(at, local(item.mount), STATION_DOCKING.strutHalfM);
  }
  for (const shiftM of candidates.sort((a, b) => Math.abs(a) - Math.abs(b))) {
    let collarM = minOut;
    for (const lines of solids) {
      let need = Infinity;
      for (const { along, out, gap } of lines) {
        const remaining = gap - along * shiftM;
        if (remaining <= 1e-8) {
          need = 0;
          break;
        }
        if (out > 0) need = Math.min(need, remaining / out);
      }
      collarM = Math.max(collarM, need);
    }
    if (collarM <= maxOut + 1e-8) return { shiftM, collarM };
  }
}

function fitCollar(
  plan: StationPlan,
  berth: StationBerth,
  f: BerthFrame,
  ship: ShipDockProfile,
): BerthFitResult {
  const D = STATION_DOCKING;
  const half = slotHalf(plan, berth);
  let best: BerthFit | undefined;
  for (const lock of ship.airlocks) {
    // The ship's door faces the wall.
    const heading = wrapAngle(
      Math.atan2(-f.out[1], -f.out[0]) -
        Math.atan2(lock.normal[1], lock.normal[0]),
    );
    let lo = 0,
      hi = 0,
      bulge = 0;
    const points: StationPoint[] = [];
    const project = (p: StationPoint) => {
      const q = rotate([p[0] - lock.hatch[0], p[1] - lock.hatch[1]], heading);
      const along = dot(q, f.along),
        out = dot(q, f.out);
      points.push([along, out]);
      bulge = Math.max(bulge, -out);
      return along;
    };
    // Slots are allocated by hull length. Projections beyond the stern still
    // have to clear the wall and everything standing off it.
    for (const p of ship.hull) {
      const along = project(p);
      lo = Math.min(lo, along);
      hi = Math.max(hi, along);
    }
    for (const p of ship.outside ?? []) project(p);
    const clear = clearApproach(
      plan,
      f,
      points,
      Math.max(-D.collarShiftM, -half - lo),
      Math.min(D.collarShiftM, half - hi),
      Math.max(D.collarMinM, bulge + D.wallClearanceM),
      D.collarMaxM,
    );
    if (!clear) continue;
    const { shiftM, collarM } = clear;
    if (best && Math.abs(best.shiftM) <= Math.abs(shiftM)) continue;
    const door = from(f, shiftM, collarM);
    const hatch = rotate(lock.hatch, heading);
    best = {
      berthId: berth.id,
      kind: berth.kind as DockKind,
      entryId: lock.id,
      pose: {
        x: round(door[0] - hatch[0]),
        y: round(door[1] - hatch[1]),
        heading,
      },
      collarM: round(collarM),
      shiftM: round(shiftM),
    };
  }
  return best ? { ok: true, fit: best } : { ok: false, code: "no-room" };
}

/** Alongside the bay, the cargo door in front of the middle of its mouth. */
function fitCargo(
  plan: StationPlan,
  berth: StationBerth,
  ship: ShipDockProfile,
): BerthFitResult {
  const door = ship.cargoDoors?.[0];
  if (!door || !ship.hull.length) return { ok: false, code: "no-cargo-door" };
  const f = berthFrame(plan, berth);
  const heading = wrapAngle(
    Math.atan2(-f.out[1], -f.out[0]) -
      Math.atan2(door.normal[1], door.normal[0]),
  );
  const near = Math.min(
    ...ship.hull.map((p) => dot(rotate(p, heading), f.out)),
  );
  const hatch = rotate(door.hatch, heading);
  const spot = from(f, -dot(hatch, f.along), STATION_DOCKING.cargoGapM - near);
  return {
    ok: true,
    fit: {
      berthId: berth.id,
      kind: "cargo",
      entryId: door.id,
      pose: { x: spot[0], y: spot[1], heading },
      collarM: 0,
      shiftM: 0,
    },
  };
}

/** Nose first over the middle of the pad, engines, guns and all, with a door whose stairs have room below. */
function fitPad(
  plan: StationPlan,
  berth: StationBerth,
  f: BerthFrame,
  ship: ShipDockProfile,
): BerthFitResult {
  const pad = padRect(plan, berth),
    hangar = plan.rooms.find(({ id }) => id === berth.hangar);
  if (!pad || !hangar) return { ok: false, code: "no-such-berth" };
  const heading = wrapAngle(Math.atan2(f.out[0], -f.out[1])),
    points = [...ship.hull, ...(ship.outside ?? [])].map((p) =>
      rotate(p, heading),
    ),
    // Both boxes along the berth's own directions, from its place at the mouth.
    box = (list: readonly StationPoint[], dir: StationPoint) => {
      const at = list.map((p) => dot(p, dir));
      return [Math.min(...at), Math.max(...at)] as const;
    },
    walls = (rect: StationRect, dir: StationPoint) =>
      box(
        [
          [rect[0] - berth.at[0], rect[1] - berth.at[1]],
          [rect[2] - berth.at[0], rect[3] - berth.at[1]],
        ],
        dir,
      ),
    n = berth.normal,
    a: StationPoint = [n[1], -n[0]],
    [aLo, aHi] = box(points, f.along),
    [oLo, oHi] = box(points, f.out),
    [left, right] = walls(pad, a),
    [back, mouth] = walls(pad, n),
    clear = 2 * LANDING_PAD.clearM - 1e-6;
  if (aHi - aLo > right - left - clear || oHi - oLo > mouth - back - clear)
    return { ok: false, code: "no-room" };
  const side = (left + right - aLo - aHi) / 2,
    out = (back + mouth - oLo - oHi) / 2,
    [hLeft, hRight] = walls(hangar.rect, a),
    [hBack, hFront] = walls(hangar.rect, n),
    door = ship.airlocks.find(({ hatch, normal }) => {
      const h = rotate(hatch, heading),
        way = rotate(normal, heading),
        reach = PAD.stairRunM + 1,
        u = side + dot(h, f.along) + dot(way, f.along) * reach,
        v = out + dot(h, f.out) + dot(way, f.out) * reach;
      return u > hLeft && u < hRight && v > hBack && v < hFront;
    });
  if (!door) return { ok: false, code: "no-room" };
  const spot = from(f, side, out);
  return {
    ok: true,
    fit: {
      berthId: berth.id,
      kind: "pad",
      entryId: door.id,
      pose: { x: spot[0], y: spot[1], heading },
      collarM: 0,
      shiftM: 0,
    },
  };
}

// ------------------------------------------------------------------ asking for a berth

export type BerthState = "free" | "taken" | "closed";
export interface BerthOffer {
  berthId: string;
  kind: DockKind;
  state: BerthState | "unfit";
  /** Why it cannot be used, in words. */
  note: string;
}
export interface BerthTraffic {
  /** Berths with a ship or a reservation. */
  taken: ReadonlySet<string>;
  /** Berths closed by traffic control. */
  closed: ReadonlySet<string>;
}

export function berthState(
  plan: StationPlan,
  berthId: string,
  traffic: BerthTraffic,
): BerthState {
  if (traffic.closed.has(berthId)) return "closed";
  return berthGroup(plan, berthId).some((id) => traffic.taken.has(id))
    ? "taken"
    : "free";
}

/** Every ship berth of the station with its answer for this ship, in plan order. */
export function berthOffers(
  plan: StationPlan,
  ship: ShipDockProfile,
  traffic: BerthTraffic,
): BerthOffer[] {
  return shipBerths(plan).map(({ id, kind }) => {
    const fit = fitBerth(plan, id, ship);
    if (!fit.ok)
      return {
        berthId: id,
        kind,
        state: "unfit",
        note: BERTH_REFUSAL_TEXT[fit.code],
      };
    const state = berthState(plan, id, traffic);
    return {
      berthId: id,
      kind,
      state,
      note: state === "free" ? "" : state === "taken" ? "Taken" : "Closed",
    };
  });
}

/** Largest class a pilot can walk ashore from. */
export function largestBerthClass(plan: StationPlan) {
  let largest: ShipClass | undefined;
  for (const { kind, maxClass } of plan.berths) {
    if (kind === "eva" || kind === "cargo") continue;
    if (!largest || CLASS_RANK[maxClass] > CLASS_RANK[largest])
      largest = maxClass;
  }
  return largest;
}

/** Why the station cannot take this ship at the berth it asks for, or at any, and which ones would do.
 * Undefined: it can, now or later. */
export function berthRefusal(
  plan: StationPlan,
  ship: ShipDockProfile,
  wanted = "",
): string | undefined {
  const all = berthOffers(plan, ship, { taken: new Set(), closed: new Set() }),
    asked = all.find(({ berthId }) => berthId === wanted),
    // Nobody can walk off at a cargo bay, so it is no answer to somebody who asks for a berth.
    fit = all.filter(
      ({ state, kind }) => state !== "unfit" && kind !== "cargo",
    );
  if (wanted ? asked && asked.state !== "unfit" : fit.length) return;
  if (wanted && !asked) return BERTH_REFUSAL_TEXT["no-such-berth"];
  if (asked?.kind === "cargo") return asked.note;
  if (!ship.airlocks.length)
    return "This ship has no airlock that can open to a station";
  if (fit.length) {
    const names = fit.slice(0, 3).map(({ berthId }) => berthId);
    return `${wanted}: ${asked!.note}. Dock at ${names.join(" or ")}`;
  }
  const largest = largestBerthClass(plan) ?? "XS";
  return CLASS_RANK[ship.shipClass] > CLASS_RANK[largest]
    ? `Your ship is too large to dock here. It is class ${ship.shipClass}, and the berths take up to ${largest}`
    : "No berth here has room for a ship of this shape";
}

/**
 * The berth traffic control gives: the one asked for, else a free one, the nearest. `undefined` means
 * wait. A ship that fits nowhere is refused before this is asked. A cargo bay is only for ships that
 * ask for it: nobody can walk off there.
 */
export function assignBerth(
  offers: readonly BerthOffer[],
  wanted = "",
  /** How far each one is from the ship. Without it they count in the order of the plan. */
  farM: (berthId: string) => number = () => 0,
): string | undefined {
  const free = offers
    .filter(({ state }) => state === "free")
    .sort((a, b) => farM(a.berthId) - farM(b.berthId));
  if (wanted) return free.find(({ berthId }) => berthId === wanted)?.berthId;
  // A pad first: its ship is out of everybody's way within seconds.
  return (
    free.find(({ kind }) => kind === "pad") ??
    free.find(({ kind }) => kind !== "cargo")
  )?.berthId;
}

// ------------------------------------------------------------------ clamps

/** Offset of a ship from where it will stand, along the berth's own directions. */
export function dockingOffset(
  f: BerthFrame,
  target: StationPose,
  ship: StationPose,
) {
  const d: StationPoint = [ship.x - target.x, ship.y - target.y];
  return {
    outM: dot(d, f.out),
    sideM: dot(d, f.along),
    turnRad: wrapAngle(target.heading - ship.heading),
  };
}
export type CaptureProblem = "too-far" | "sideways" | "turn" | "fast" | "spin";

/** Why the clamps cannot take the ship yet, or undefined when they can. */
export function captureProblem(
  f: BerthFrame,
  fit: BerthFit,
  ship: StationMotion,
): CaptureProblem | undefined {
  const box = CAPTURE[fit.kind];
  if (
    ![ship.x, ship.y, ship.vx, ship.vy, ship.heading, ship.omega].every(
      Number.isFinite,
    )
  )
    return "too-far";
  const o = dockingOffset(f, fit.pose, ship);
  if (o.outM > box.outM || o.outM < -box.inM) return "too-far";
  if (Math.abs(o.sideM) > box.sideM) return "sideways";
  if (Math.abs(o.turnRad) > box.headingRad) return "turn";
  if (Math.hypot(ship.vx, ship.vy) > box.speedMs) return "fast";
  if (Math.abs(ship.omega) > box.spinRadS) return "spin";
  return;
}

export interface ClampMove {
  from: StationMotion;
  to: StationMotion;
  seconds: number;
}
/** A smooth path to rest in the berth that starts with the ship's own speed. */
export function clampMove(ship: StationMotion, target: StationPose): ClampMove {
  const D = STATION_DOCKING;
  const distance = Math.hypot(target.x - ship.x, target.y - ship.y);
  const turn = Math.abs(wrapAngle(target.heading - ship.heading));
  return {
    from: ship,
    to: { ...target, vx: 0, vy: 0, omega: 0 },
    seconds: Math.max(
      D.clampMinSeconds,
      Math.min(
        D.clampMaxSeconds,
        Math.max(distance / D.clampSpeedMs, turn * 8),
      ),
    ),
  };
}
/** The push away from a collar. It ends with the ship drifting out at `pushM / pushSeconds`. */
export function releaseMove(f: BerthFrame, pose: StationPose): ClampMove {
  const { pushM, pushSeconds } = STATION_DOCKING;
  const speed = pushM / pushSeconds;
  return {
    from: { ...pose, vx: 0, vy: 0, omega: 0 },
    to: {
      x: pose.x + f.out[0] * pushM,
      y: pose.y + f.out[1] * pushM,
      heading: pose.heading,
      vx: f.out[0] * speed,
      vy: f.out[1] * speed,
      omega: 0,
    },
    seconds: pushSeconds,
  };
}
/** Pose and speed on a clamp path after `t` seconds (cubic Hermite, exact at both ends). */
export function clampPose({ from: a, to: b, seconds }: ClampMove, t: number) {
  if (t <= 0) return { ...a };
  if (t >= seconds) return { ...b };
  const s = t / seconds;
  const axis = (p0: number, v0: number, p1: number, v1: number) => {
    const d = p1 - p0,
      m0 = v0 * seconds,
      m1 = v1 * seconds;
    return [
      p0 + m0 * s + (3 * d - 2 * m0 - m1) * s * s + (m0 + m1 - 2 * d) * s ** 3,
      (m0 + 2 * (3 * d - 2 * m0 - m1) * s + 3 * (m0 + m1 - 2 * d) * s * s) /
        seconds,
    ] as const;
  };
  const [x, vx] = axis(a.x, a.vx, b.x, b.vx);
  const [y, vy] = axis(a.y, a.vy, b.y, b.vy);
  const [h, omega] = axis(
    a.heading,
    a.omega,
    a.heading + wrapAngle(b.heading - a.heading),
    b.omega,
  );
  return { x, y, vx, vy, heading: wrapAngle(h), omega };
}

// ------------------------------------------------------------------ one visit, step by step

/**
 * hold: waiting for a berth. assigned: the berth is reserved, fly in. clamping: the clamps move the
 * ship. docked: held. releasing: doors shut, collar back, pushed out. departing: flying again, the
 * berth stays reserved until the ship is out of the way. Only on a pad: sinking, on the way down to
 * the ship's own hangar, where it is docked; rising, on the way up again. Others see "returning" for
 * a pad that goes up empty after that.
 */
export type BerthPhase =
  | "hold"
  | "assigned"
  | "clamping"
  | "sinking"
  | "docked"
  | "releasing"
  | "rising"
  | "departing";

/** The ship cannot be flown in these phases. */
export const berthHoldsShip = (phase: string) =>
  phase === "clamping" ||
  phase === "sinking" ||
  phase === "docked" ||
  phase === "releasing" ||
  phase === "rising";

/** A berth as the landing and departures boards show it. */
export interface StationBerthInfo {
  berthId: string;
  shipName?: string;
  state: "free" | "assigned" | "arriving" | "docked" | "leaving";
  lines?: string[];
  tone?: "ok" | "warn" | "bad";
}
/** Every berth of a plan with its accepted row, in the order of the plan. */
export function berthInfo(
  plan: StationPlan,
  rows: Iterable<{ berthId: string; state: string; shipName?: string }>,
): StationBerthInfo[] {
  const byId = new Map([...rows].map((row) => [row.berthId, row]));
  return shipBerths(plan).map(({ id: berthId }) => {
    const row = byId.get(berthId),
      phase = row?.state;
    const known = row?.shipName ? { shipName: row.shipName } : {};
    if (phase === "closed")
      return { berthId, state: "free", tone: "bad", lines: ["Closed"] };
    if (phase === "assigned" || phase === "returning")
      return { berthId, state: "assigned", tone: "warn", lines: ["Reserved"] };
    if (phase === "clamping" || phase === "sinking")
      return {
        berthId,
        ...known,
        state: "arriving",
        tone: "warn",
        lines: ["Arriving"],
      };
    if (phase === "docked")
      return { berthId, ...known, state: "docked", lines: ["Docked"] };
    if (phase === "releasing" || phase === "rising" || phase === "departing")
      return {
        berthId,
        ...known,
        state: "leaving",
        tone: "warn",
        lines: ["Leaving"],
      };
    return { berthId, state: "free", tone: "ok", lines: ["Free"] };
  });
}

/** How far the collar is out, 0 to 1. Bays have no collar: their ramp counts the same way. */
export function collarExtension(phase: string, seconds: number) {
  const s = Math.max(0, Math.min(1, seconds / STATION_DOCKING.collarSeconds));
  if (phase === "docked") return s;
  if (phase === "releasing") return 1 - s;
  return 0;
}
/** People can walk between ship and station. */
export const collarOpen = (phase: string, seconds: number) =>
  phase === "docked" && collarExtension(phase, seconds) === 1;

/** Floor between the wall and the ship's door, as corners in the station frame. */
export function collarFloor(
  f: BerthFrame,
  fit: Pick<BerthFit, "kind" | "collarM" | "shiftM">,
): StationPoint[][] {
  if (berthOpensToSpace(fit.kind)) return [];
  const { porchDepthM: d, porchHalfM: w, tubeHalfM: h } = STATION_DOCKING;
  const box = (a0: number, a1: number, o0: number, o1: number) => [
    from(f, a0, o0),
    from(f, a1, o0),
    from(f, a1, o1),
    from(f, a0, o1),
  ];
  return [
    box(Math.min(0, fit.shiftM) - w, Math.max(0, fit.shiftM) + w, 0, d),
    box(fit.shiftM - h, fit.shiftM + h, d, fit.collarM),
  ];
}
/** The point is on the walkway between station and ship, or within `marginM` of it. */
export function inCollar(
  f: BerthFrame,
  fit: Pick<BerthFit, "kind" | "collarM" | "shiftM">,
  p: StationPoint,
  marginM = 0,
) {
  if (berthOpensToSpace(fit.kind)) return false;
  const D = STATION_DOCKING;
  const d: StationPoint = [p[0] - f.at[0], p[1] - f.at[1]];
  const out = dot(d, f.out),
    along = dot(d, f.along);
  if (out < -marginM || out > fit.collarM + marginM) return false;
  const lo = Math.min(0, fit.shiftM) - D.porchHalfM,
    hi = Math.max(0, fit.shiftM) + D.porchHalfM;
  return out <= D.porchDepthM
    ? along >= lo - marginM && along <= hi + marginM
    : Math.abs(along - fit.shiftM) <= D.tubeHalfM + marginM;
}

/** Metres from a point in the station frame to the station's outline, 0 when over it. */
export function stationOutlineDistance(plan: StationPlan, at: StationPoint) {
  return Math.min(
    ...plan.wings.map((wing) => {
      const [x, y] = rotate(
        [at[0] - wing.origin[0], at[1] - wing.origin[1]],
        -wing.angleDeg * deg,
      );
      const [x0, y0, x1, y1] = wing.bounds;
      return Math.hypot(
        Math.max(x0 - x, 0, x - x1),
        Math.max(y0 - y, 0, y - y1),
      );
    }),
  );
}
/** Room for the largest ship at a berth: to each side of the mouth's middle, and out from the wall (m). */
export const HELD_SHIP = { sideM: 35, outM: 45 } as const;
/** Clear round the middle of a mooring, for a ship of 40 m at any heading, and to each side of the way there (m). */
export const MOORING = { shipM: 30, wayM: 6 } as const;
/**
 * May this gun of the station shoot at `target` (station frame)? Not when the shot crosses a lane or a
 * held or moored ship that the plan keeps clear of it, or ends there. A shot that misses flies on, so give the farthest
 * point it can reach. Combat asks this.
 */
export function gunMayFire(
  plan: StationPlan,
  gunId: string,
  target: StationPoint,
): boolean {
  const gun = plan.outside?.find(
    ({ id, kind }) => id === gunId && kind === "turret",
  );
  if (!gun) return false;
  const { lanes = [], berths = [], moorings = [] } = gun.holdFire ?? {};
  const near = (a: StationPoint, b: StationPoint, clear: number) =>
    segmentDistance(gun.at, target, a, b) < clear;
  return !(
    plan.lanes.some(
      ({ id, width, points }) =>
        lanes.includes(id) &&
        points.some((p, i) => i > 0 && near(points[i - 1]!, p, width / 2)),
    ) ||
    plan.outside!.some(({ id, at, airlock }) => {
      if (!moorings.includes(id)) return false;
      const door = plan.berths.find((berth) => berth.id === airlock);
      return (
        near(at, at, MOORING.shipM) ||
        (!!door && near(berthFrame(plan, door).at, at, MOORING.wayM))
      );
    }) ||
    plan.berths.some((berth) => {
      if (!berths.includes(berth.id)) return false;
      const { at, along, out } = berthFrame(plan, berth),
        corner = (side: number, far: number): StationPoint => [
          at[0] + along[0] * side + out[0] * far,
          at[1] + along[1] * side + out[1] * far,
        ];
      const { sideM, outM } = HELD_SHIP;
      // The middle line of the ship's place, as wide as the place is deep.
      return near(
        corner(outM / 2 - sideM, outM / 2),
        corner(sideM - outM / 2, outM / 2),
        outM / 2,
      );
    })
  );
}
