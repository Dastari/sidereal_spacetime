/**
 * Pure geometry and meaning of a station's ship lanes (issue #490): the way to a berth and back, the
 * lamps beside it, what they show, and the approach helper's words.
 */
import {
  berthOpensToSpace,
  type StationBerth,
  type StationLane,
  type StationPlan,
  type StationPoint,
} from "@sidereal/content/station-plan";
import { wrapAngle } from "./eva";
import {
  CAPTURE,
  STATION_DOCKING,
  berthFrame,
  berthState,
  captureProblem,
  dockingOffset,
  inPadBay,
  shipBerths,
  type BerthFit,
  type BerthTraffic,
  type ShipDockProfile,
  type StationMotion,
} from "./station-docking";

const sub = (a: StationPoint, b: StationPoint): StationPoint => [
  a[0] - b[0],
  a[1] - b[1],
];
const len = (v: StationPoint) => Math.hypot(v[0], v[1]);

/** A point `s` metres along a line, and the direction there. */
export function pointAlong(points: readonly StationPoint[], s: number) {
  let left = Math.max(0, s);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      d = sub(points[i]!, a),
      l = len(d);
    if (!l) continue;
    if (left <= l || i === points.length - 1) {
      const t = Math.min(left, l);
      return {
        at: [a[0] + (d[0] / l) * t, a[1] + (d[1] / l) * t] as StationPoint,
        dir: [d[0] / l, d[1] / l] as StationPoint,
      };
    }
    left -= l;
  }
  return { at: points[0]!, dir: [1, 0] as StationPoint };
}
export const lineLength = (points: readonly StationPoint[]) =>
  points.slice(1).reduce((sum, p, i) => sum + len(sub(p, points[i]!)), 0);

/** The nearest point of a line: distance along it, and the signed distance beside it (+ = left). */
export function nearestAlong(points: readonly StationPoint[], p: StationPoint) {
  let best = { along: 0, beside: Infinity, distance: Infinity },
    start = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      d = sub(points[i]!, a),
      l = len(d);
    if (!l) continue;
    const r = sub(p, a);
    const t = Math.max(0, Math.min(l, (r[0] * d[0] + r[1] * d[1]) / l));
    const distance = Math.hypot(r[0] - (d[0] / l) * t, r[1] - (d[1] / l) * t);
    if (distance < best.distance - 1e-9)
      best = {
        along: start + t,
        distance,
        beside: distance * Math.sign(d[0] * r[1] - d[1] * r[0] || 1),
      };
    start += l;
  }
  return best;
}

/** The way from the lane's open end to a berth, and the way out again. */
export interface BerthRoute {
  lane: StationLane;
  /** Distance along the lane where the way to the berth turns off (m). */
  turnOffM: number;
  /** From the lane to the berth's mouth: first point on the lane, last at the berth. */
  spur: StationPoint[];
  inbound: StationPoint[];
  outbound: StationPoint[];
}
export function berthRoute(
  plan: StationPlan,
  berthId: string,
): BerthRoute | undefined {
  const berth = shipBerths(plan).find(({ id }) => id === berthId);
  const lane = berth && plan.lanes.find(({ id }) => id === berth.lane);
  if (!berth || !lane) return;
  const f = berthFrame(plan, berth);
  const mouth: StationPoint = [
    f.at[0] + f.out[0] * 14,
    f.at[1] + f.out[1] * 14,
  ];
  const { along: turnOffM } = nearestAlong(lane.points, mouth);
  const start = pointAlong(lane.points, turnOffM).at;
  // Fly along the wall until level with the berth, then straight in.
  const beside =
    (mouth[0] - start[0]) * f.along[0] + (mouth[1] - start[1]) * f.along[1];
  const elbow: StationPoint = [
    start[0] + f.along[0] * beside,
    start[1] + f.along[1] * beside,
  ];
  const spur = [start, elbow, berth.kind === "pad" ? f.at : mouth].filter(
    (p, i, all) => !i || len(sub(p, all[i - 1]!)) > 0.5,
  );
  const before: StationPoint[] = [],
    after: StationPoint[] = [];
  let s = 0;
  lane.points.forEach((p, i) => {
    if (i) s += len(sub(p, lane.points[i - 1]!));
    if (s < turnOffM - 0.5) before.push(p);
    else if (s > turnOffM + 0.5) after.push(p);
  });
  const back = [...spur].reverse();
  return {
    lane,
    turnOffM,
    spur,
    inbound: [...before, ...spur],
    outbound: [...back, ...(lane.oneWay ? after : [...before].reverse())],
  };
}

// ------------------------------------------------------------------ lamps

export interface LaneLamp {
  at: StationPoint;
  /** Distance along the lane, or along the way to the berth (m). */
  s: number;
  laneId: string;
  /** Set for lamps on the way from the lane to this berth. */
  berthId: string;
}
export const LANE_LAMPS = {
  stepM: 12,
  spurHalfM: 6,
  /** Distance of a gate and its hold ring from the lane's open end (m). */
  gateM: 28,
} as const;

function rows(
  points: readonly StationPoint[],
  half: number,
): Omit<LaneLamp, "laneId" | "berthId">[] {
  const total = lineLength(points),
    count = Math.max(1, Math.round(total / LANE_LAMPS.stepM));
  const lamps: Omit<LaneLamp, "laneId" | "berthId">[] = [];
  for (let i = 0; i <= count; i++) {
    const s = (total * i) / count;
    // Turn with the bend, so both rows stay beside the line.
    const a = pointAlong(points, Math.max(0, s - 0.01)).dir,
      b = pointAlong(points, Math.min(total, s + 0.01)).dir,
      { at } = pointAlong(points, s);
    const m: StationPoint = [a[0] + b[0], a[1] + b[1]],
      l = len(m) || 1,
      dir: StationPoint = [m[0] / l, m[1] / l];
    const reach = half / Math.max(0.6, dir[0] * a[0] + dir[1] * a[1]);
    for (const side of [-1, 1])
      lamps.push({
        at: [at[0] - dir[1] * side * reach, at[1] + dir[0] * side * reach],
        s,
      });
  }
  return lamps;
}
/** Only open bays and pads get rows. Some plans also set the flag on collars
 * like Nelcynda T2, where the lane width is clearance for a side-on ship. */
const hasApproachLights = (berth: StationBerth) =>
  berth.approachLights && berthOpensToSpace(berth.kind);
export const litBerths = (plan: StationPlan) =>
  shipBerths(plan).filter(hasApproachLights);
export const litLanes = (plan: StationPlan) =>
  plan.lanes.filter(({ id }) =>
    litBerths(plan).some(({ lane }) => lane === id),
  );
export function laneLamps(plan: StationPlan): LaneLamp[] {
  return [
    ...litLanes(plan).flatMap((lane) =>
      rows(lane.points, lane.width / 2)
        // At a tight bend the inner row would stand in the other leg.
        .filter(
          ({ at }) =>
            nearestAlong(lane.points, at).distance > lane.width / 2 - 2,
        )
        .map((lamp) => ({ ...lamp, laneId: lane.id, berthId: "" })),
    ),
    ...litBerths(plan).flatMap(({ id }) => {
      const route = berthRoute(plan, id);
      if (!route) return [];
      const { spur, lane } = route;
      const total = lineLength(spur);
      return (
        rows(spur, LANE_LAMPS.spurHalfM)
          // The lane's own rows already mark the first part.
          .filter(({ s }) => s > lane.width / 2 + 1 || total < lane.width)
          .map((lamp) => ({ ...lamp, laneId: lane.id, berthId: id }))
      );
    }),
  ];
}

/** A cargo bay stands between two piers: how wide each is, and where its lamp stands on top (m). */
const PIER = { widthM: 3, outM: 1.1, topM: 6.5 } as const;
/** The two status lamps in the frame of every berth's mouth. `up` is their height above the dock deck. */
export function berthLamps(plan: StationPlan) {
  return shipBerths(plan).flatMap((berth) => {
    const f = berthFrame(plan, berth),
      pier = berth.kind === "cargo" ? PIER : undefined,
      // The station roof hides lamps against the wall in the overhead view.
      // Put the pair on the outer corners of the fixed porch lid (3.02 m high).
      porch = !berthOpensToSpace(berth.kind),
      half = porch
        ? berthHalfM(plan, berth) - 0.4
        : berthHalfM(plan, berth) + (pier ? pier.widthM / 2 : 0),
      out = porch ? STATION_DOCKING.porchDepthM - 0.5 : (pier?.outM ?? 0.6);
    return [-1, 1].map((side) => ({
      berthId: berth.id,
      laneId: berth.lane,
      at: [
        f.at[0] + f.along[0] * half * side + f.out[0] * out,
        f.at[1] + f.along[1] * half * side + f.out[1] * out,
      ] as StationPoint,
      up: porch ? 3.02 : (pier?.topM ?? 1.4),
    }));
  });
}
/** Half the width of a berth's frame along the wall (m). */
export function berthHalfM(plan: StationPlan, berth: StationBerth) {
  if (!berthOpensToSpace(berth.kind)) return STATION_DOCKING.porchHalfM;
  const [x0, y0, x1, y1] = plan.rooms.find(({ id }) => id === berth.room)!.rect;
  return (
    (Math.abs(berth.normal[0]) > 0.5 ? y1 - y0 : x1 - x0) / 2 -
    (berth.kind === "cargo" ? PIER.widthM : 1)
  );
}

/** Unique gate label for a lane: district letter alone when singular, else letter + 1-based index. */
export function laneGateLabel(plan: StationPlan, laneId: string): string {
  const lane = plan.lanes.find(({ id }) => id === laneId);
  if (!lane) return "";
  const letter =
    plan.districts.find(({ id }) => id === lane.district)?.letter ?? "";
  if (!letter) return laneId.toUpperCase();
  const sameDistrict = plan.lanes.filter((l) => l.district === lane.district);
  if (sameDistrict.length <= 1) return letter;
  return `${letter}${sameDistrict.findIndex((l) => l.id === lane.id) + 1}`;
}

/** Every lane's gate: on the lane near its open end, lamps on both sides. */
export function laneGates(plan: StationPlan) {
  return plan.lanes.map((lane) => {
    const { at, dir } = pointAlong(lane.points, LANE_LAMPS.gateM);
    return {
      laneId: lane.id,
      letter: laneGateLabel(plan, lane.id),
      at,
      dir,
      halfM: lane.width / 2 + 4,
    };
  });
}

/** Nearest the towers of a gate come to the middle of its lane, less than its `halfM` (m), and the room a
 * ship keeps to them on each side. */
const TOWER_M = 3.5,
  GATE_ROOM_M = 1.5;
/** The gate a ship flies through to its berth and, on a lane for both ways, out again. Undefined: the
 * ship is too wide, or its berth has no lane. */
export function gateFor(
  plan: StationPlan,
  berthId: string,
  ship: Pick<ShipDockProfile, "hull" | "outside">,
) {
  const lane = shipBerths(plan).find(({ id }) => id === berthId)?.lane,
    gate = laneGates(plan).find(({ laneId }) => laneId === lane),
    half = Math.max(
      ...[...ship.hull, ...(ship.outside ?? [])].map(([x]) => Math.abs(x)),
    );
  return gate && half + GATE_ROOM_M <= gate.halfM - TOWER_M ? gate : undefined;
}

/** What a lamp says. Colours and meaning are those of design sheet 01. */
export type LaneSignal = "idle" | "inbound" | "hold" | "closed" | "outbound";
export const LANE_COLORS: Record<Exclude<LaneSignal, "idle">, string> = {
  inbound: "#46e08a",
  hold: "#ffb02e",
  closed: "#ff5a4a",
  outbound: "#ffffff",
};

/** The viewer's own visit: what their ship is doing here. */
export interface LaneViewer {
  phase: string;
  berthId: string;
  /** The ship does not fit through the gate of its lane, and flies round it. */
  wide?: boolean;
}
/** What the lamps of a lane and of the ways to its berths show to this viewer. */
export function laneSignals(
  plan: StationPlan,
  traffic: BerthTraffic,
  viewer?: LaneViewer,
) {
  const lanes = new Map<string, { signal: LaneSignal; untilM: number }>();
  const berths = new Map<string, LaneSignal>();
  const route = viewer?.berthId ? berthRoute(plan, viewer.berthId) : undefined;
  const leaving =
    viewer?.phase === "releasing" || viewer?.phase === "departing";
  const coming = viewer?.phase === "assigned" || viewer?.phase === "clamping";
  for (const lane of plan.lanes) {
    const own = shipBerths(plan).filter((b) => b.lane === lane.id);
    const shut =
      own.length > 0 &&
      own.every((b) => berthState(plan, b.id, traffic) === "closed");
    let signal: LaneSignal = shut ? "closed" : "idle";
    if (route?.lane.id === lane.id && leaving) signal = "outbound";
    else if (route?.lane.id === lane.id && coming) signal = "inbound";
    else if (viewer?.phase === "hold" && !shut) signal = "hold";
    lanes.set(lane.id, {
      signal,
      // Green up to the turn-off, white from there on (or back, on a two-way lane).
      untilM:
        route?.lane.id !== lane.id
          ? Infinity
          : lane.oneWay
            ? route.turnOffM
            : lineLength(lane.points),
    });
  }
  for (const { id } of shipBerths(plan))
    berths.set(
      id,
      id === viewer?.berthId && leaving
        ? "outbound"
        : id === viewer?.berthId && coming
          ? "inbound"
          : id === viewer?.berthId
            ? "idle"
            : berthState(plan, id, traffic) === "free"
              ? "idle"
              : "closed",
    );
  return { lanes, berths };
}

/** What the sign of a lane's gate shows: only to a ship that flies through this gate. */
export function gateSignal(
  lane: Pick<StationLane, "id" | "oneWay">,
  signals: ReturnType<typeof laneSignals>,
  viewer?: LaneViewer,
): LaneSignal {
  const signal = signals.lanes.get(lane.id)?.signal ?? "idle";
  return signal !== "closed" &&
    // A lane for one way is left at its other end.
    (viewer?.wide || (signal === "outbound" && lane.oneWay))
    ? "idle"
    : signal;
}

/** One lamp's signal, its direction of travel (+1 along `s`) and where it is on the run (m). */
export function lampSignal(
  lamp: LaneLamp,
  signals: ReturnType<typeof laneSignals>,
  oneWay: boolean,
): { signal: LaneSignal; run: number } {
  const lane = signals.lanes.get(lamp.laneId);
  if (lamp.berthId) {
    const signal = signals.berths.get(lamp.berthId) ?? "idle";
    const base = lane && Number.isFinite(lane.untilM) ? lane.untilM : 0;
    return {
      signal,
      run: signal === "outbound" ? -lamp.s : base + lamp.s,
    };
  }
  if (!lane) return { signal: "idle", run: 0 };
  const { signal, untilM } = lane;
  if (signal === "inbound")
    return lamp.s <= untilM + 1
      ? { signal, run: lamp.s }
      : { signal: "idle", run: 0 };
  if (signal === "outbound") {
    if (oneWay)
      return lamp.s >= untilM - 1
        ? { signal, run: lamp.s - untilM }
        : { signal: "idle", run: 0 };
    return lamp.s <= untilM + 1
      ? { signal, run: untilM - lamp.s }
      : { signal: "idle", run: 0 };
  }
  return { signal, run: 0 };
}

/** Brightness of a lamp, 0 to 1. Slow and smooth, never a flash; steady with reduced motion. */
export function lampLevel(
  signal: LaneSignal,
  runM: number,
  seconds: number,
  reducedMotion = false,
): number {
  if (signal === "idle") return 0.42;
  if (signal === "closed" || reducedMotion) return 1;
  if (signal === "hold")
    return 0.55 + 0.45 * Math.cos((2 * Math.PI * seconds) / 2.8);
  // A light with a tail that runs 45 m/s, one every 72 m.
  const phase = (seconds * 45 - runM) / 72;
  const behind = phase - Math.floor(phase);
  const head = Math.min(1, (1 - behind) * 12);
  return 0.22 + 0.78 * Math.max((1 - behind) ** 3, 0) * head;
}

// ------------------------------------------------------------------ approach helper

export type ApproachStep =
  | "hold"
  | "gate"
  | "lane"
  | "slow"
  | "turn"
  | "come-in"
  | "back-off"
  | "forward"
  | "back"
  | "steady"
  | "clamps"
  | "docked"
  | "leave";
export interface Approach {
  step: ApproachStep;
  text: string;
  /** Metres still to fly, metres per second, metres beside the line (+ = you are left of it). */
  distanceM: number;
  speedMs: number;
  offsetM: number;
}

export function approachAdvice(
  plan: StationPlan,
  viewer: LaneViewer,
  fit: BerthFit | undefined,
  ship: StationMotion,
): Approach {
  const speedMs = Math.hypot(ship.vx, ship.vy);
  const at: StationPoint = [ship.x, ship.y];
  const say = (
    step: ApproachStep,
    text: string,
    distanceM = 0,
    offsetM = 0,
  ): Approach => ({ step, text, distanceM, speedMs, offsetM });
  if (viewer.phase === "hold") {
    const [ring] = holdRings(plan, fit && berthRoute(plan, fit.berthId)?.lane);
    return say(
      "hold",
      "All berths are taken. Wait at the hold ring.",
      ring ? len(sub(ring.at, at)) : 0,
    );
  }
  const route = berthRoute(plan, viewer.berthId);
  const berth = shipBerths(plan).find(({ id }) => id === viewer.berthId);
  if (!route || !berth) return say("lane", "Fly to your berth.");
  const lit = hasApproachLights(berth),
    // The ship flies into a room of the station.
    inside = berth.kind === "pad";
  if (viewer.phase === "clamping")
    return say(
      "clamps",
      berth.kind === "cargo"
        ? "Hands off. The beams steady your ship."
        : berth.kind === "pad"
          ? "Hands off. The station has your ship. Weapons are off."
          : "Hands off. The clamps have your ship.",
    );
  if (viewer.phase === "sinking") return say("clamps", "Down to your hangar.");
  if (viewer.phase === "rising")
    return say("leave", "Up to the bay. Wait for the white light.");
  if (viewer.phase === "docked")
    return say(
      "docked",
      berth.kind === "cargo"
        ? `Held at ${berth.id}. Open the cargo door to unload.`
        : berth.kind === "pad"
          ? "In your hangar. The stairs are out."
          : `Docked at ${berth.id}. The way out is open.`,
    );
  if (viewer.phase === "releasing")
    return say(
      "leave",
      berth.kind === "pad"
        ? "Stairs in. Wait for the pad."
        : "Letting go. Wait for the white light.",
    );
  if (viewer.phase === "departing") {
    const near = nearestAlong(route.outbound, at);
    return say(
      "leave",
      inside && near.along < lineLength(route.spur) - 1
        ? "Back out slowly."
        : lit
          ? "Follow the white lights out."
          : "Leave along the lane.",
      lineLength(route.outbound) - near.along,
      near.beside,
    );
  }
  if (!fit) return say("lane", "Fly to your berth.");
  const f = berthFrame(plan, berth);
  const box = CAPTURE[fit.kind];
  const o = dockingOffset(f, fit.pose, ship);
  const near = nearestAlong(route.inbound, at);
  const left =
    lineLength(route.inbound) -
    near.along +
    (inside ? Math.max(0, -dockingDepth(f, fit)) : 0);
  const straight = Math.hypot(o.outM, o.sideM);
  // Before the door of a hangar, not beside it or somewhere behind the station.
  const inBay = inside && inPadBay(plan, berth, at);
  const close = inside
    ? inBay || (o.outM <= 60 && Math.abs(o.sideM) < LANE_LAMPS.spurHalfM * 2)
    : straight < 45;
  if (!close) {
    if (near.distance > route.lane.width * 1.5 && !viewer.wide)
      return say(
        "gate",
        `Fly to Gate ${laneGateLabel(plan, route.lane.id)}.`,
        len(sub(pointAlong(route.lane.points, LANE_LAMPS.gateM).at, at)),
      );
    if (speedMs > 40)
      return say("slow", "Slow down to 40 m/s.", left, near.beside);
    return say(
      "lane",
      lit
        ? `Follow the green lights to ${berth.id}.`
        : `Fly down the lane to ${berth.id}.`,
      left,
      near.beside,
    );
  }
  const problem = captureProblem(f, fit, ship);
  if (!problem)
    return say(
      "steady",
      fit.kind === "cargo"
        ? "Good. The beams take over."
        : "Good. The clamps take over.",
      straight,
      o.sideM,
    );
  if (inside && (problem === "fast" || problem === "spin"))
    return say(
      "slow",
      problem === "spin" ? "Stop turning." : "Stop over the pad.",
      straight,
      o.sideM,
    );
  if (speedMs > Math.max(box.speedMs, straight / 3))
    return say(
      "slow",
      `Slow down to ${Math.max(box.speedMs, Math.round(straight / 4))} m/s.`,
      straight,
      o.sideM,
    );
  if (Math.abs(o.sideM) > box.sideM && !inside) {
    // Along the wall: say it as the pilot sees it.
    const nose =
      -Math.sin(ship.heading) * -f.along[0] * o.sideM +
      Math.cos(ship.heading) * -f.along[1] * o.sideM;
    return nose > 0
      ? say("forward", "Move forward along the wall.", straight, o.sideM)
      : say("back", "Go back along the wall.", straight, o.sideM);
  }
  if (inBay && Math.abs(o.sideM) > box.sideM) {
    // Over the pad beside the mark: nose or stern to it, whichever is nearer, then straight there.
    const mark = Math.atan2(at[0] - fit.pose.x, fit.pose.y - at[1]),
      nose = wrapAngle(mark - ship.heading),
      back = Math.abs(nose) > Math.PI / 2,
      turn = back ? wrapAngle(nose + Math.PI) : nose;
    if (Math.abs(turn) > box.headingRad / 2)
      return say(
        "turn",
        `Turn ${turn > 0 ? "left" : "right"} ${Math.round((Math.abs(turn) * 180) / Math.PI)}°, ${back ? "stern" : "nose"} to the mark.`,
        straight,
        o.sideM,
      );
    return back
      ? say("back", "Go back to the mark, slowly.", straight, o.sideM)
      : say("forward", "Forward to the mark, slowly.", straight, o.sideM);
  }
  // A ship has no keys for sideways: beside a wall it turns only where the clamps reach it.
  const turnM = inside
    ? Math.abs(o.sideM) <= box.sideM
      ? 60
      : box.outM * 1.5
    : box.outM - 2;
  if (Math.abs(o.turnRad) > box.headingRad && o.outM <= turnM)
    return say(
      "turn",
      `Turn ${o.turnRad > 0 ? "left" : "right"} ${Math.round((Math.abs(wrapAngle(o.turnRad)) * 180) / Math.PI)}°.`,
      straight,
      o.sideM,
    );
  if (o.outM < -box.inM)
    return say("back-off", "Too close. Back off.", straight, o.sideM);
  if (Math.abs(o.sideM) > box.sideM)
    return say("come-in", "Line up with the bay.", straight, o.sideM);
  return say(
    "come-in",
    inside ? "Straight in, slowly." : "Come in slowly.",
    straight,
    o.sideM,
  );
}
/** Where a pilot on the way steers now: a little further along the way, round the corners of the station,
 * and to the berth itself at the end. */
export function wayAhead(
  plan: StationPlan,
  { berthId, pose }: Pick<BerthFit, "berthId" | "pose">,
  ship: { x: number; y: number },
): StationPoint {
  const way = berthRoute(plan, berthId)?.inbound,
    ahead = way ? nearestAlong(way, [ship.x, ship.y]).along + 30 : Infinity;
  return way && ahead < lineLength(way)
    ? pointAlong(way, ahead).at
    : [pose.x, pose.y];
}
const dockingDepth = (
  f: ReturnType<typeof berthFrame>,
  fit: Pick<BerthFit, "pose">,
) => (fit.pose.x - f.at[0]) * f.out[0] + (fit.pose.y - f.at[1]) * f.out[1];

/** The places to wait, from the plan. Those of `lane` come first. */
export function holdRings(plan: StationPlan, lane?: StationLane) {
  const rings = (plan.outside ?? []).filter(({ kind }) => kind === "hold");
  return [
    ...rings.filter((ring) => ring.lane === lane?.id),
    ...rings.filter((ring) => ring.lane !== lane?.id),
  ];
}
