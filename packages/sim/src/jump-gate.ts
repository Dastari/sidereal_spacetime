/**
 * How a jump gate takes a ship and lets it go (#248). Pure; the server moves the ship by it, and the
 * client says with the same words what is still missing. The sequence itself is `transit-gate.ts`.
 */
import {
  gateFareNow,
  type GateFares,
  type GateLook,
} from "@sidereal/content/jump-gates";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import { evaSolids, type EvaShipModel, type P2 } from "./eva";
import { jumpTravelMicros } from "./jump-travel";
import {
  DEFAULT_TRANSIT_DURATIONS_MICROS,
  type TransitPhaseDurationsMicros,
} from "./transit-gate";

export interface GatePose {
  x: number;
  y: number;
  heading: number;
}
export interface GateMotion extends GatePose {
  vx: number;
  vy: number;
}
/** Ships keep right in the way before a gate, those that wait and those that come out: this far from its
 * middle. So nobody who waits is in the way of somebody who comes. */
export const GATE_LANE_M = 14;
/** Speed at which the pilot has the helm again. */
export const FREE_MS = 8;
const EXIT_S = 1.5;
/** Of the shaft of a post, and of a buoy. */
const POST_HALF_M = 1.4,
  BUOY_HALF_M = 0.7;
/** The gate brings the ship into the light first; from there on it is in the other space. */
export const gateDurations = (
  { light }: GateLook,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Partial<TransitPhaseDurationsMicros> => ({
  alignmentMicros: 500_000n,
  minChargingMicros: 4_000_000n,
  transitMicros:
    BigInt(Math.round(light.pullS * 1e6)) +
    jumpTravelMicros(Math.hypot(to.x - from.x, to.y - from.y)),
  exitMicros: BigInt(EXIT_S * 1e6),
});

/** From the pilot's word until the ship flies free on the other side, when the way out is free. */
export function gateJumpSeconds(
  look: GateLook,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const planned = {
    ...DEFAULT_TRANSIT_DURATIONS_MICROS.jump_gate,
    ...gateDurations(look, from, to),
  };
  return (
    Number(
      planned.alignmentMicros +
        planned.minChargingMicros +
        planned.openingMicros +
        planned.transitMicros +
        planned.exitMicros,
    ) / 1e6
  );
}

/** The ship stays in the light while its way out is not free, but not for ever. */
const LONGER_MICROS = 1_000_000n,
  LONGEST_MICROS = 10_000_000n;
/** Before the light at the other gate begins, so that it never begins twice. */
const DECIDE_MICROS = 1_300_000n;
/** How long the flight through the light takes, asked at each step of the world. `plannedMicros`: what it
 * would take with a free way out. */
export function gateFlightMicros(
  elapsedMicros: bigint,
  lengthMicros: bigint,
  plannedMicros: bigint,
  wayOutFree: () => boolean,
): bigint {
  return lengthMicros - elapsedMicros > DECIDE_MICROS ||
    elapsedMicros >= lengthMicros ||
    lengthMicros + LONGER_MICROS > plannedMicros + LONGEST_MICROS ||
    wayOutFree()
    ? lengthMicros
    : lengthMicros + LONGER_MICROS;
}

/** From the frame of the gate to the world. */
export const gateToWorld = (
  gate: GatePose,
  [x, y]: readonly [number, number],
) => {
  const c = Math.cos(gate.heading),
    s = Math.sin(gate.heading);
  return { x: gate.x + x * c - y * s, y: gate.y + x * s + y * c };
};
/** `side`: right of the way. `along`: in the way of travel, negative where ships wait. */
export const inGate = (gate: GatePose, at: { x: number; y: number }) => {
  const c = Math.cos(gate.heading),
    s = Math.sin(gate.heading),
    dx = at.x - gate.x,
    dy = at.y - gate.y;
  return { side: dx * c + dy * s, along: dy * c - dx * s };
};
const turnTo = (from: number, to: number) => {
  const d = (to - from) % (2 * Math.PI);
  return d > Math.PI ? d - 2 * Math.PI : d < -Math.PI ? d + 2 * Math.PI : d;
};

/** A gate has one front: ships go in there, and come out there the other way round. This is the gate as a
 * ship sees it that comes out: along +y, away from the light. */
export const gateWayOut = ({ x, y, heading }: GatePose): GatePose => ({
  x,
  y,
  heading: turnTo(0, heading + Math.PI),
});

/** The stations that are the solid parts of a gate. */
export const gateParts = (gateId: string, look: GateLook, gate: GatePose) =>
  look.parts.map(({ at, heading }, i) => ({
    stationId: `${gateId}-${i + 1}`,
    planId: look.plan.id,
    planRevision: look.plan.revision,
    ...gateToWorld(gate, at),
    heading: gate.heading + heading,
  }));

const posts = new WeakMap<GateLook, EvaShipModel>();
/** The posts and buoys beside the way, in the frame of the gate: solid for somebody on a spacewalk. The
 * light bars lie lower than their feet. */
export function gatePostModel(look: GateLook): EvaShipModel {
  let model = posts.get(look);
  if (model) return model;
  const [at, half] = look.lampPiece
    ? [[...look.lamps, ...look.posts], BUOY_HALF_M]
    : [look.posts, POST_HALF_M];
  model = evaSolids(
    at.flatMap(([x, y], i) =>
      [x, -x].map((side) => ({
        id: `post-${i}-${side < 0 ? "left" : "right"}`,
        outer: [
          [side - half, y - half],
          [side + half, y - half],
          [side + half, y + half],
          [side - half, y + half],
        ] as P2[],
      })),
    ),
  );
  posts.set(look, model);
  return model;
}

/** What ships fly round and never stop in: the gate with its rings and posts, from its middle. */
export const gateRadiusM = (look: GateLook | undefined) => look?.reachM ?? 330;

/** Where nobody stops who does not use the gate: in the gate, and where ships come out of it. */
export const gateKeepOut = (gate: GatePose, look: GateLook | undefined) => [
  { x: gate.x, y: gate.y, hullM: gateRadiusM(look) },
  ...(look ? [{ ...gateToWorld(gate, [0, -look.outM - 40]), hullM: 60 }] : []),
];

/** The place to stop at, before the light. */
export const gateWait = (gate: GatePose, look: GateLook) =>
  gateToWorld(gate, [GATE_LANE_M, -look.waitM]);

/** Where to fly next to come before the light: round the gate, never through it. */
export function gateApproach(
  gate: GatePose,
  look: GateLook,
  ship: { x: number; y: number },
) {
  const { side, along } = inGate(gate, ship),
    far = 4 * look.reachM;
  if (along < -look.waitM && Math.abs(side) < -along * 0.6)
    return gateWait(gate, look);
  // Passes the plane of the gate at this distance on the way to the point in front.
  const passes = along > 0 ? (Math.abs(side) * far) / (far + along) : Infinity;
  return gateToWorld(
    gate,
    passes > look.reachM * 2
      ? [0, -far]
      : [(side < 0 ? -3 : 3) * look.reachM, -look.reachM],
  );
}

/** What the pilot has to do before the gate opens. Undefined: ready. */
export function gateAdvice(
  gate: GatePose,
  look: GateLook,
  ship: GateMotion,
): string | undefined {
  const { side, along } = inGate(gate, ship);
  if (Math.hypot(side, along) > look.reachM || along > -look.startM)
    return "Fly between the lamps in front of the gate";
  if (Math.abs(side) > GATE_LANE_M + 3) return "Come to the middle of the way";
  if (
    Math.abs(turnTo(ship.heading, gate.heading)) >
    (look.bowDeg * Math.PI) / 180
  )
    return "Turn the bow to the gate";
  if (Math.hypot(ship.vx, ship.vy) > look.speedMs) return "Slow down";
  return undefined;
}

/** The smaller aperture at either end limits the whole route. */
export function gateSizeAdvice(
  look: GateLook,
  size: keyof GateFares,
  exit?: GateLook,
) {
  const wild = look.light.kind === "storm" || exit?.light.kind === "storm";
  if (size === "XL" || (wild && size === "L"))
    return wild
      ? "Wild gates take ships up to size M"
      : "This gate takes ships up to size L";
}

/** What the pilot pays. Nobody is kept in another star system for lack of money: there the gate takes
 * what the pilot has. `short`: the credits that are missing, and the gate does not open. */
export function gateFare(
  fares: GateFares,
  sizeClass: keyof GateFares,
  fromSystemId: string,
  balance: number,
) {
  const fare = gateFareNow(fares, sizeClass),
    short = Math.max(0, fare - balance);
  return fromSystemId === HOME_SYSTEM || !short
    ? { fare, short }
    : { fare: balance, short: 0 };
}

/** Half of the size of a ship, metres. */
export interface GateHull {
  width: number;
  length: number;
}
/** What may stand where a ship comes out. Without a hull it is a circle. */
export interface GateObstacle extends GatePose {
  radiusM: number;
  hull?: GateHull;
}
/** Metres that stay free between two hulls. */
const APART_M = 1;
/** Is this lane of the way out free? `side`: metres from the middle, seen by the ship that comes out. */
function laneFree(
  out: GatePose,
  look: GateLook,
  side: number,
  ship: GateHull,
  other: GateObstacle,
) {
  const at = inGate(out, other),
    turn = other.heading - out.heading,
    c = Math.abs(Math.cos(turn)),
    s = Math.abs(Math.sin(turn)),
    { width, length } = other.hull ?? {
      width: other.radiusM,
      length: other.radiusM,
    },
    wide = other.hull ? width * c + length * s : width,
    long = other.hull ? length * c + width * s : length;
  return (
    Math.abs(at.side - side) > ship.width + wide + APART_M ||
    at.along < look.light.atM - (ship.length + long) ||
    at.along > look.outM + ship.length + long + FREE_MS
  );
}
/** The lane in which a ship can come out: its own, or the other one. Undefined: somebody is in both. */
export const gateLane = (
  gate: GatePose,
  look: GateLook,
  ship: GateHull,
  others: readonly GateObstacle[],
): number | undefined =>
  [GATE_LANE_M, -GATE_LANE_M].find((side) =>
    others.every((other) =>
      laneFree(gateWayOut(gate), look, side, ship, other),
    ),
  );
/** Where a ship is put when the way out stays blocked: beside the way, behind the last lamps, and never
 * into somebody else. */
export function gateBeside(
  gate: GatePose,
  look: GateLook,
  ship: GateHull,
  others: readonly GateObstacle[],
): GatePose {
  const out = gateWayOut(gate),
    mine = Math.hypot(ship.width, ship.length);
  for (let row = 0; ; row++)
    for (const side of [1, -1, 2, -2]) {
      const at = gateToWorld(out, [side * 70, look.reachM + 40 + row * 60]);
      if (
        others.every(
          ({ x, y, radiusM }) =>
            Math.hypot(x - at.x, y - at.y) > mine + radiusM + APART_M,
        )
      )
        return { ...at, heading: out.heading };
    }
}
/** Is `other` between the ship that starts and the light? */
export function inGateRun(
  gate: GatePose,
  look: GateLook,
  ship: { x: number; y: number },
  other: { x: number; y: number },
  radiusM: number,
): boolean {
  const { side, along } = inGate(gate, other);
  return (
    Math.abs(side) < look.mouthM + radiusM &&
    along > inGate(gate, ship).along &&
    along < look.light.atM + radiusM
  );
}

const STEP_S = 0.05;
/** The step into the light that ends `t` seconds after the pull began: slow first, then faster. */
export function gatePull(
  gate: GatePose,
  { light }: GateLook,
  ship: GateMotion,
  t: number,
): GateMotion {
  const left = (at: number) => 1 - Math.max(0, at / light.pullS) ** 2,
    share = t >= light.pullS ? 0 : left(t) / left(t - STEP_S),
    { side, along } = inGate(gate, ship),
    // Straight long before it is in the light.
    aside = share ** 4,
    { x, y } = gateToWorld(gate, [
      side * share,
      light.atM + (along - light.atM) * share,
    ]);
  return {
    x,
    y,
    heading: gate.heading + turnTo(gate.heading, ship.heading) * aside,
    vx: share ? (x - ship.x) / STEP_S : 0,
    vy: share ? (y - ship.y) / STEP_S : 0,
  };
}
/** Metres that a ship is out of the light, `t` seconds after it came. */
export function gateWayM({ light, outM }: GateLook, t: number) {
  const left = EXIT_S - Math.min(EXIT_S, Math.max(0, t)),
    k = (outM - light.atM - FREE_MS * EXIT_S) / EXIT_S ** 2;
  return outM - light.atM - FREE_MS * left - k * left * left;
}
/** How much of the way to its lane a ship has made that comes out of the middle. Never nothing, so that its
 * place says which lane it is. */
const asideShare = ({ middleM }: GateLook, wayM: number) => {
  if (!middleM) return 1;
  const k = Math.min(1, wayM / middleM);
  return 0.02 + 0.98 * k * k * (3 - 2 * k);
};
/** Out of the light: fast first, then at the speed at which the pilot takes over. */
export function gateThrow(
  gate: GatePose,
  look: GateLook,
  t: number,
  lane = GATE_LANE_M,
): GateMotion {
  const out = gateWayOut(gate),
    left = EXIT_S - Math.min(EXIT_S, Math.max(0, t)),
    k = (look.outM - look.light.atM - FREE_MS * EXIT_S) / EXIT_S ** 2,
    speed = FREE_MS + 2 * k * left,
    way = gateWayM(look, t);
  return {
    ...gateToWorld(out, [lane * asideShare(look, way), look.light.atM + way]),
    heading: out.heading,
    vx: -Math.sin(out.heading) * speed,
    vy: Math.cos(out.heading) * speed,
  };
}
/** The lane this ship comes out in. Undefined: it was put beside the way. */
export function gateLaneOf(gate: GatePose, look: GateLook, ship: GatePose) {
  const { side, along } = inGate(gateWayOut(gate), ship);
  // How far aside it should be here.
  const aside = GATE_LANE_M * asideShare(look, along - look.light.atM);
  // Out of the middle it moves aside, and the world has moved it straight on for one step since.
  const slackM = look.middleM ? 3 : 0.5;
  return along < look.outM + 1 && Math.abs(Math.abs(side) - aside) < slackM
    ? Math.sign(side) * GATE_LANE_M
    : undefined;
}
