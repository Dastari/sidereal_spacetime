/**
 * How a computer captain flies and fights (#1224, wiki `Design/Features/Proposed/Computer-Flown
 * Ships`). Pure rules: what it does next, which part it aims at, and the controls of this step. It
 * holds the same stick as a pilot; the ship, its guns and its power obey the ordinary rules
 * (`packages/world/src/pirate-ships.ts`).
 */
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import {
  guidance,
  pastRocks,
  ROCK_ROOM_M,
  routeLeg,
  type RouteMotion,
  type RouteObstacle,
} from "./autopilot";
import { headingCaptureRate, type FlightEnvelope } from "./ifcs";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { SPACE_DISCOVERY_RADIUS_METERS } from "./spatial-cells";

type Fix = { x: number; y: number };
export const CAPTAIN_STAGES = [
  "patrol",
  /** A crew below the level of this place: it says so and does no harm. */
  "watching",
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
  /** Its rounds do this share of their damage: a computer misses less than a person. */
  shotShare: 0.5,
  /** Of that, a pirate's rounds do this share to a crew up to `mildLevel`, and all of it from `fullLevel`
   * on. A starter ship that faces it and does nothing keeps its helm for 52 s, not for 30. */
  mildShare: 0.3,
  mildLevel: 3,
  fullLevel: 5,
  /** Its rounds pass the helm of the other ship at least this far, if it has the choice. */
  helmClearM: 2,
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
  target?: {
    cargo: boolean;
    shotFirst: boolean;
    /** Near enough for a word. A scanner finds a ship long before its crew can see who speaks. */
    inSight: boolean;
    /** Below the level from which it takes cargo here. */
    spared: boolean;
  };
}
export function nextCaptainStage(
  f: CaptainFacts,
  warningS: number = CAPTAIN.warningS,
  brokenShare: number = CAPTAIN.brokenShare,
): CaptainStage {
  // Manoeuvring jets alone take nobody anywhere.
  if (f.stage === "beaten" || f.stuckS >= CAPTAIN.stuckS || f.mains <= 0)
    return "beaten";
  if (
    f.stage === "leaving" ||
    f.recalled ||
    !f.loaded ||
    f.guns <= brokenShare ||
    f.mains <= brokenShare
  )
    return "leaving";
  if (!f.target) return "patrol";
  if (f.target.shotFirst) return "attack";
  // No goods any more, and it does not shoot: nothing to gain.
  if (!f.target.cargo) return "patrol";
  if (f.target.spared) return f.target.inSight ? "watching" : "patrol";
  if (f.stage === "attack") return "attack";
  if (f.stage === "warning")
    return f.inStageS >= warningS ? "attack" : "warning";
  // Until then it comes nearer without a word.
  return f.target.inSight ? "warning" : "patrol";
}

/** The share of their damage that a pirate's rounds do to a ship with this highest level aboard, or with
 * nobody aboard. */
export function pirateShotShare(level: number = CAPTAIN.fullLevel) {
  const { shotShare, mildShare, mildLevel, fullLevel } = CAPTAIN,
    full = clamp((level - mildLevel) / (fullLevel - mildLevel), 0, 1);
  return shotShare * (mildShare + (1 - mildShare) * full);
}

/** Whether it holds the trigger, so many seconds into the fight. */
export const holdsTrigger = (
  inStageS: number,
  burst: number = CAPTAIN.burstS,
  pause: number = CAPTAIN.pauseS,
) => inStageS % (burst + pause) < burst;

export interface TargetPart extends Fix {
  id: string;
  kind: "gun" | "main";
  works: boolean;
}
/** Metres between `spare` and the way of a round from `from` to `to`. */
function wayClearOf(from: Fix, to: Fix, spare: Fix) {
  const x = to.x - from.x,
    y = to.y - from.y,
    along = ((spare.x - from.x) * x + (spare.y - from.y) * y) / (x * x + y * y),
    t = clamp(along || 0, 0, 1);
  return Math.hypot(from.x + t * x - spare.x, from.y + t * y - spare.y);
}
/** Its guns first, so that it shoots less; then what it flies with. Never a reactor, and never through a
 * `helm`: a ship that nobody can steer or defend is no fight and brings no cargo. If every way leads past
 * the helm, the one that is farthest from it. Undefined: it can do neither any more, so nobody shoots at
 * it. */
export function partToAimAt(
  parts: readonly TargetPart[],
  from: Fix,
  current: string,
  helms: readonly Fix[] = [],
): TargetPart | undefined {
  const left = parts
    .filter((p) => p.works)
    .map((part) => ({
      part,
      far: Math.hypot(part.x - from.x, part.y - from.y),
      clear: Math.min(...helms.map((helm) => wayClearOf(from, part, helm))),
    }));
  if (!left.length) return;
  for (const kind of ["gun", "main"] as const) {
    const safe = left.filter(
      ({ part, clear }) => part.kind === kind && clear >= CAPTAIN.helmClearM,
    );
    if (safe.length)
      return (
        safe.find(({ part }) => part.id === current) ??
        safe.reduce((a, b) => (b.far < a.far ? b : a))
      ).part;
  }
  return left.reduce((a, b) => (b.clear > a.clear ? b : a)).part;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (n: number, lo: number, hi: number) =>
  Math.max(lo, Math.min(hi, n));
const STILL = { throttle: 0, turn: 0, sprint: false };

/** Nose on `aim`, and `keepM` away from `target`. */
function holdNoseOn(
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
/** The next point on the way to `goal` round these rocks, for a ship this wide. */
export const roundRocks = (
  from: Fix,
  goal: Fix,
  rocks: readonly RouteObstacle[],
  shipRadiusM: number,
): Fix | undefined => routeLeg(from, goal, pastRocks(rocks, shipRadiusM));
/** Nose on the other ship and at this distance from it. With a rock in the way it flies round: to where
 * it sees that ship again, not only up to the rock. */
export function facePast(
  ship: RouteMotion,
  target: Fix & { vx: number; vy: number },
  aim: Fix,
  keepM: number,
  envelope: FlightEnvelope,
  rocks: readonly RouteObstacle[],
  shipRadiusM: number,
) {
  // It sees past the edge with a little to spare: when it backs off, the rock must not hide the other
  // ship again.
  const cover = rocks.find((rock) => {
    const beside = Math.hypot(target.x - rock.x, target.y - rock.y) - 1;
    return (
      wayClearOf(ship, target, rock) <
      Math.min(rock.radius + ROCK_ROOM_M, Math.max(rock.radius, beside))
    );
  });
  let way: Fix | undefined;
  if (cover) {
    // Behind the other ship, as seen from the rock, nothing of it is hidden.
    const x = target.x - cover.x,
      y = target.y - cover.y,
      on = keepM / 2 / (Math.hypot(x, y) || 1),
      goal = { x: target.x + x * on, y: target.y + y * on };
    way = roundRocks(ship, goal, rocks, shipRadiusM) ?? goal;
  } else if (Math.hypot(target.x - ship.x, target.y - ship.y) > keepM * 1.1)
    way = roundRocks(ship, target, rocks, shipRadiusM);
  const order = way
    ? holdNoseOn(ship, { ...way, vx: 0, vy: 0 }, way, 0, envelope)
    : holdNoseOn(ship, target, aim, keepM, envelope);
  if (
    order.throttle < 0 &&
    !backIsClear(ship, SHIP_FLIGHT_SPEED.reverse, rocks, shipRadiusM)
  )
    order.throttle = 0;
  return order;
}

/** When a broadside can take the next impact and the bow cannot, show
 * the stronger shoulder while the batteries cool. No sideways thrust. */
export function shieldTurn(
  ship: RouteMotion,
  target: Fix,
  envelope: FlightEnvelope,
  side: number,
) {
  const bearing = Math.atan2(ship.x - target.x, target.y - ship.y);
  const error = wrap(bearing + (side * Math.PI) / 4 - ship.heading);
  const profile = PREFAB_FLIGHT_PROFILE;
  return {
    ...STILL,
    turn:
      headingCaptureRate(error, profile, envelope, 0.05) /
      profile.maxAngularSpeed,
  };
}

/** A captain reversing to its preferred range must also see the rock
 * behind it. Ignore any obstruction a reverse would carry it away from. */
function backIsClear(
  ship: RouteMotion,
  span: number,
  rocks: readonly RouteObstacle[],
  radius: number,
) {
  const end = {
    x: ship.x + Math.sin(ship.heading) * span,
    y: ship.y - Math.cos(ship.heading) * span,
  };
  return rocks.every((rock) => {
    const apart = Math.hypot(ship.x - rock.x, ship.y - rock.y);
    return (
      wayClearOf(ship, end, rock) >=
      Math.min(apart, rock.radius + radius + ROCK_ROOM_M)
    );
  });
}

/** Slowly round the middle of its area. Its place on the circle follows from where it is. */
export function patrolSteering(
  ship: RouteMotion,
  middle: Fix,
  envelope: FlightEnvelope,
  round: (goal: Fix) => Fix | undefined = () => undefined,
) {
  const at = Math.atan2(ship.y - middle.y, ship.x - middle.x) + 0.5,
    goal = {
      x: middle.x + Math.cos(at) * CAPTAIN.patrolM,
      y: middle.y + Math.sin(at) * CAPTAIN.patrolM,
    };
  const { turn, throttle } = guidance(ship, round(goal) ?? goal, envelope);
  return {
    turn,
    sprint: false,
    throttle: Math.min(CAPTAIN.patrolThrottle, throttle),
  };
}
/** Guns and shields rest in cruise, and it needs an exact heading first: only out of their sight. */
export const cruisesFrom = (ship: Fix, from: Fix) =>
  Math.hypot(ship.x - from.x, ship.y - from.y) > CAPTAIN.seesM;
/** Straight away from whoever it fought: under fire with all its thrust at once, then at cruise. Not
 * with a rock in the way: the way round it turns with every metre, and cruise needs an exact heading, so
 * a ship close to a rock never got away from it. */
export function fleeSteering(
  ship: RouteMotion,
  from: Fix,
  envelope: FlightEnvelope,
  round: (goal: Fix) => Fix | undefined = () => undefined,
) {
  const onward = (dx: number, dy: number) => {
    const far = 20_000 / (Math.hypot(dx, dy) || 1);
    return { x: ship.x + dx * far, y: ship.y + dy * far };
  };
  const straight = onward(ship.x - from.x, ship.y - from.y),
    way = round(straight),
    goal = way ? onward(way.x - ship.x, way.y - ship.y) : straight;
  if (way || !cruisesFrom(ship, from))
    return holdNoseOn(ship, { ...goal, vx: 0, vy: 0 }, goal, 0, envelope);
  const { turn, throttle, sprint } = guidance(ship, goal, envelope);
  return { turn, throttle, sprint };
}

/** Leave enough room to stop behind a ship ahead in the same lane.
 * A stopped leader can be waiting for an engine repair. */
export function convoyThrottle(
  ship: RouteMotion,
  leader: RouteMotion,
  clearM: number,
  envelope: FlightEnvelope,
) {
  const dx = leader.x - ship.x,
    dy = leader.y - ship.y,
    x = -Math.sin(ship.heading),
    y = Math.cos(ship.heading),
    ahead = x * dx + y * dy;
  if (ahead <= 0 || Math.abs(y * dx - x * dy) >= clearM) return 1;
  const speed = Math.max(0, leader.vx * x + leader.vy * y);
  const brake = Math.min(
    PREFAB_FLIGHT_PROFILE.maxAcceleration,
    envelope.reverse,
  );
  // Use half the theoretical deceleration to leave room for lateral correction.
  const limit = Math.sqrt(Math.max(0, speed ** 2 + brake * (ahead - clearM)));
  return Math.min(1, limit / SHIP_FLIGHT_SPEED.forward);
}
