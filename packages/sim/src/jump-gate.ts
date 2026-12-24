/**
 * How a jump gate takes a ship and lets it go (#248). Pure; the server moves the ship by it, and the
 * client says with the same words what is still missing. The sequence itself is `transit-gate.ts`.
 */
import type { GateLook } from "@sidereal/content/jump-gates";
import type { TransitPhaseDurationsMicros } from "./transit-gate";

export interface GatePose {
  x: number;
  y: number;
  heading: number;
}
export interface GateMotion extends GatePose {
  vx: number;
  vy: number;
}
/** The ship is in the light after this time; the other space lasts to the end of the phase. */
export const GATE_PULL_S = 0.8;
/** Speed at which the pilot has the helm again. */
const FREE_MS = 8;
const TRANSIT_S = 6,
  EXIT_S = 1.5;
export const GATE_DURATIONS: Partial<TransitPhaseDurationsMicros> = {
  transitMicros: BigInt(TRANSIT_S * 1e6),
  exitMicros: BigInt(EXIT_S * 1e6),
};

/** The ship stays in the light while its way out is not free, but not for ever. */
const LONGER_MICROS = 1_000_000n,
  LONGEST_MICROS = BigInt((TRANSIT_S + 10) * 1e6);
/** Before the light at the other gate begins, so that it never begins twice. */
const DECIDE_MICROS = 1_300_000n;
/** How long the flight through the light takes, asked at each step of the world. */
export function gateFlightMicros(
  elapsedMicros: bigint,
  lengthMicros: bigint,
  wayOutFree: () => boolean,
): bigint {
  return lengthMicros - elapsedMicros > DECIDE_MICROS ||
    elapsedMicros >= lengthMicros ||
    lengthMicros + LONGER_MICROS > LONGEST_MICROS ||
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

/** The stations that are the solid parts of a gate. */
export const gateParts = (gateId: string, look: GateLook, gate: GatePose) =>
  look.parts.map(({ at, heading }, i) => ({
    stationId: `${gateId}-${i + 1}`,
    planId: look.plan.id,
    planRevision: look.plan.revision,
    ...gateToWorld(gate, at),
    heading: gate.heading + heading,
  }));

/** The place to stop at, before the light. */
export const gateWait = (gate: GatePose, look: GateLook) =>
  gateToWorld(gate, [0, -look.waitM]);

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
  if (Math.hypot(side, along) > look.reachM || along > 0)
    return "Fly between the lamps in front of the gate";
  if (Math.abs(side) > look.mouthM * 0.6)
    return "Come to the middle of the way";
  if (
    Math.abs(turnTo(ship.heading, gate.heading)) >
    (look.bowDeg * Math.PI) / 180
  )
    return "Turn the bow to the gate";
  if (Math.hypot(ship.vx, ship.vy) > look.speedMs) return "Slow down";
  return undefined;
}

/** Is this ship where another one is going to come out? */
export function inGateExit(
  gate: GatePose,
  look: GateLook,
  ship: { x: number; y: number },
  radiusM: number,
): boolean {
  const { side, along } = inGate(gate, ship);
  return (
    Math.abs(side) < look.mouthM + radiusM &&
    along > -(look.light.deepM + radiusM) &&
    along < look.outM + 2 * radiusM
  );
}

const STEP_S = 0.05;
/** The step into the light that ends `t` seconds after the pull began: slow first, then faster. */
export function gatePull(
  gate: GatePose,
  ship: GateMotion,
  t: number,
): GateMotion {
  const left = (at: number) => 1 - Math.max(0, at / GATE_PULL_S) ** 2,
    share = t >= GATE_PULL_S ? 0 : left(t) / left(t - STEP_S),
    x = gate.x + (ship.x - gate.x) * share,
    y = gate.y + (ship.y - gate.y) * share;
  return {
    x,
    y,
    heading: gate.heading + turnTo(gate.heading, ship.heading) * share,
    vx: share ? (x - ship.x) / STEP_S : 0,
    vy: share ? (y - ship.y) / STEP_S : 0,
  };
}
/** Out of the light: fast first, then at the speed at which the pilot takes over. */
export function gateThrow(
  gate: GatePose,
  look: GateLook,
  t: number,
): GateMotion {
  const left = EXIT_S - Math.min(EXIT_S, Math.max(0, t)),
    k = (look.outM - FREE_MS * EXIT_S) / EXIT_S ** 2,
    speed = FREE_MS + 2 * k * left;
  return {
    ...gateToWorld(gate, [0, look.outM - FREE_MS * left - k * left * left]),
    heading: gate.heading,
    vx: -Math.sin(gate.heading) * speed,
    vy: Math.cos(gate.heading) * speed,
  };
}
