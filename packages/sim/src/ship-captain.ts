/**
 * How a computer captain flies and fights (#1224, wiki `Design/Features/Proposed/Computer-Flown
 * Ships`). Pure rules: what it does next, which part it aims at, and the controls of this step. It
 * holds the same stick as a pilot; the ship, its guns and its power obey the ordinary rules
 * (`packages/world/src/pirate-ships.ts`).
 */
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { guidance, type RouteMotion } from "./autopilot";
import { headingCaptureRate, type FlightEnvelope } from "./ifcs";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { SPACE_DISCOVERY_RADIUS_METERS } from "./spatial-cells";

type Fix = { x: number; y: number };
export const CAPTAIN_STAGES = [
  "patrol",
  "warning",
  "attack",
  "leaving",
  "beaten",
] as const;
export type CaptainStage = (typeof CAPTAIN_STAGES)[number];

export const CAPTAIN = {
  /** Without a scanner on it a ship is seen as near as this, by players and captains alike. */
  seesM: SPACE_DISCOVERY_RADIUS_METERS,
  warningS: 20,
  /** It cannot steer or thrust for this long: it gives up. */
  stuckS: 5,
  /** The distance it keeps from the ship it warns, and from the one it fights. */
  warnM: 320,
  fightM: 230,
  patrolM: 350,
  patrolThrottle: 0.5,
  /** One volley, then a pause. A computer that never lets go of the trigger breaks the helm of a
   * small ship within a second, before a person can do anything. */
  burstS: 0.4,
  pauseS: 2.6,
  /** It leaves when only this share of its guns or of its main thrust is left. */
  brokenShare: 0.5,
} as const;

export interface CaptainFacts {
  stage: CaptainStage;
  inStageS: number;
  /** For how long it has not been able to fly. 0: it flies. */
  stuckS: number;
  /** Share of its guns that still work, and of its main thrust. */
  guns: number;
  mains: number;
  /** A gun that works still has a round. */
  loaded: boolean;
  /** Its base calls it home. */
  recalled: boolean;
  /** Undefined: nobody it may fight is there. */
  target?: { cargo: boolean; shotFirst: boolean };
}
export function nextCaptainStage(f: CaptainFacts): CaptainStage {
  // Manoeuvring jets alone take nobody anywhere.
  if (f.stage === "beaten" || f.stuckS >= CAPTAIN.stuckS || f.mains <= 0)
    return "beaten";
  if (
    f.stage === "leaving" ||
    f.recalled ||
    !f.loaded ||
    f.guns <= CAPTAIN.brokenShare ||
    f.mains <= CAPTAIN.brokenShare
  )
    return "leaving";
  if (!f.target) return "patrol";
  if (f.target.shotFirst) return "attack";
  // No goods any more, and it does not shoot: nothing to gain.
  if (!f.target.cargo) return "patrol";
  if (f.stage === "attack") return "attack";
  if (f.stage === "warning")
    return f.inStageS >= CAPTAIN.warningS ? "attack" : "warning";
  return "warning";
}

/** Whether it holds the trigger, so many seconds into the fight. */
export const holdsTrigger = (inStageS: number) =>
  inStageS % (CAPTAIN.burstS + CAPTAIN.pauseS) < CAPTAIN.burstS;

export interface TargetPart extends Fix {
  id: string;
  kind: "gun" | "main";
  works: boolean;
}
/** Its guns first, so that it shoots less; then what it flies with. Never a reactor. Undefined: it
 * can do neither any more, so nobody shoots at it. */
export function partToAimAt(
  parts: readonly TargetPart[],
  from: Fix,
  current: string,
): TargetPart | undefined {
  for (const kind of ["gun", "main"] as const) {
    const left = parts.filter((p) => p.works && p.kind === kind);
    const far = (p: Fix) => Math.hypot(p.x - from.x, p.y - from.y);
    if (left.length)
      return (
        left.find(({ id }) => id === current) ??
        left.reduce((a, b) => (far(b) < far(a) ? b : a))
      );
  }
  return undefined;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const STILL = { throttle: 0, turn: 0, sprint: false };

/** Nose on `aim`, and `keepM` away from `target`. */
export function holdNoseOn(
  ship: RouteMotion,
  target: Fix & { vx: number; vy: number },
  aim: Fix,
  keepM: number,
  envelope: FlightEnvelope,
) {
  const error = wrap(
    Math.atan2(-(aim.x - ship.x), aim.y - ship.y) - ship.heading,
  );
  const profile = PREFAB_FLIGHT_PROFILE,
    turn =
      headingCaptureRate(error, profile, envelope, 0.05) /
      profile.maxAngularSpeed;
  // Pushing before the nose is round would carry it sideways.
  if (Math.abs(error) > 0.7) return { ...STILL, turn };
  const dx = target.x - ship.x,
    dy = target.y - ship.y,
    away = Math.hypot(dx, dy) || 1;
  const speed = (target.vx * dx + target.vy * dy) / away + (away - keepM) / 4;
  return {
    turn,
    sprint: false,
    throttle: clamp(
      speed /
        (speed >= 0 ? SHIP_FLIGHT_SPEED.forward : SHIP_FLIGHT_SPEED.reverse),
      -1,
      1,
    ),
  };
}
/** Slowly round the middle of its area. Its place on the circle follows from where it is. */
export function patrolSteering(
  ship: RouteMotion,
  middle: Fix,
  envelope: FlightEnvelope,
) {
  const at = Math.atan2(ship.y - middle.y, ship.x - middle.x) + 0.5,
    goal = {
      x: middle.x + Math.cos(at) * CAPTAIN.patrolM,
      y: middle.y + Math.sin(at) * CAPTAIN.patrolM,
    };
  const { turn, throttle } = guidance(ship, goal, envelope);
  return {
    turn,
    sprint: false,
    throttle: Math.min(CAPTAIN.patrolThrottle, throttle),
  };
}
/** The drive gives no thrust while it gets ready for cruise, and guns rest: only out of their sight. */
export const cruisesFrom = (ship: Fix, from: Fix) =>
  Math.hypot(ship.x - from.x, ship.y - from.y) > CAPTAIN.seesM;
/** Straight away from whoever it fought: under fire with all its thrust at once, then at cruise. */
export function fleeSteering(
  ship: RouteMotion,
  from: Fix,
  envelope: FlightEnvelope,
) {
  const dx = ship.x - from.x,
    dy = ship.y - from.y,
    far = Math.hypot(dx, dy) || 1,
    goal = {
      x: ship.x + (dx / far) * 20_000,
      y: ship.y + (dy / far) * 20_000,
    };
  if (!cruisesFrom(ship, from))
    return holdNoseOn(ship, { ...goal, vx: 0, vy: 0 }, goal, 0, envelope);
  const { turn, throttle, sprint } = guidance(ship, goal, envelope);
  return { turn, throttle, sprint };
}
