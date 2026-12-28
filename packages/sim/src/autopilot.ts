/** How the autopilot flies: the same rules for the server, which steers, and the helm, which shows
 * the route. The order itself is in `packages/world/src/ship-autopilot.ts`. */
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { STANDARD_CRUISE_SPEED, SUPERCRUISE_SPEED } from "./flight-definition";
import {
  headingCaptureRate,
  straightCruise,
  type FlightEnvelope,
} from "./ifcs";
import { PREFAB_FLIGHT_PROFILE } from "./prefab-flight";
import { AUTO_TRANSIT_DISTANCE, TRANSIT_SPEED } from "./supercruise";

/** Why a ship stops that nobody flies (#1592): the server writes it, the client knows it by this text. */
export const NOBODY_FLIES = "Nobody at the helm";
type Fix = { x: number; y: number };
export type RouteMotion = Fix & {
  heading: number;
  omega: number;
  vx: number;
  vy: number;
};
export type RouteStage =
  "Aligning" | "Cruising" | "Approach" | "Braking" | "Arrived";
export const cruiseSpeed = (envelope: FlightEnvelope | undefined) =>
  envelope?.cruiseSpeed ?? STANDARD_CRUISE_SPEED;
export function parseFlightEnvelope(
  json: string | undefined,
): FlightEnvelope | undefined {
  if (!json) return;
  try {
    const e = JSON.parse(json);
    if (
      e.cruiseSpeed !== undefined &&
      e.cruiseSpeed !== 0 &&
      (!Number.isFinite(e.cruiseSpeed) ||
        e.cruiseSpeed < STANDARD_CRUISE_SPEED ||
        e.cruiseSpeed > SUPERCRUISE_SPEED)
    )
      return;
    if (
      [
        e.forward,
        e.reverse,
        e.left,
        e.right,
        e.angularPositive,
        e.angularNegative,
      ].every((v) => Number.isFinite(v) && v >= 0)
    )
      return e;
  } catch {
    // A pending or rejected flight compilation cannot steer a route.
  }
}

export function canNavigate(
  e: FlightEnvelope | undefined,
): e is FlightEnvelope {
  return (
    !!e &&
    cruiseSpeed(e) > 0 &&
    e.forward > 0 &&
    e.reverse > 0 &&
    e.angularPositive > 0 &&
    e.angularNegative > 0
  );
}

/** Pilot inputs that bring a ship to a point and stop it there. */
export function guidance(
  ship: RouteMotion,
  goal: Fix,
  envelope: FlightEnvelope,
) {
  const dx = goal.x - ship.x,
    dy = goal.y - ship.y;
  const distance = Math.hypot(dx, dy);
  const speed = Math.hypot(ship.vx, ship.vy);
  const drift = Math.atan2(-dx, dy) - ship.heading;
  const error = Math.atan2(Math.sin(drift), Math.cos(drift));
  const command = (
    stage: RouteStage,
    turn = 0,
    throttle = 0,
    sprint = false,
  ) => ({ stage, turn, throttle, sprint });
  if (
    !Number.isFinite(distance + speed + error + ship.omega) ||
    !canNavigate(envelope)
  )
    return command("Braking");
  if (distance < 4)
    return command(
      speed < 0.45 && Math.abs(ship.omega) <= 0.033 ? "Arrived" : "Braking",
    );
  // Budget six 20 Hz samples for observation and command delivery. Turn
  // is a rate request. The server closes the loop on actual angular velocity.
  const profile = PREFAB_FLIGHT_PROFILE;
  const turn =
    headingCaptureRate(error, profile, envelope, 0.3) / profile.maxAngularSpeed;
  // Settle accurately before spooling up. Close in, tolerate a small cross-track
  // error so the pilot never chases a moving bearing directly over the mark.
  const crossTrack = 1.5 / distance;
  const standing = speed < 2;
  const tolerance =
    standing && distance > 50
      ? Math.min(0.003, Math.max(0.0005, crossTrack))
      : Math.max(standing ? 0.018 : 0.06, crossTrack);
  // An inherited spin can cross the bearing even while the nose appears
  // aligned. Hold zero throttle until the opposite jets can arrest it.
  const braking = Math.min(
    profile.maxAngularAcceleration,
    ship.omega > 0 ? envelope.angularNegative : envelope.angularPositive,
  );
  if (
    Math.abs(error) > tolerance ||
    Math.abs(ship.omega) > (standing ? 0.033 : 0.12) ||
    ship.omega ** 2 / (2 * braking) > tolerance
  )
    return command("Aligning", turn);
  // Keep the ordinary approach curve below 90 m/s. Above it use the extra
  // distance to brake at 85% of available reverse acceleration, reserving
  // the whole approach for settling and lateral correction (v² = u² + 2as).
  const limit = cruiseSpeed(envelope);
  const reverse = Math.min(profile.maxAcceleration, envelope.reverse);
  const remaining = distance - 2;
  const approach = STANDARD_CRUISE_SPEED ** 2 / (0.92 * reverse);
  const wanted = Math.min(
    limit,
    Math.sqrt(
      remaining > approach
        ? STANDARD_CRUISE_SPEED ** 2 +
            2 * 0.85 * reverse * (remaining - approach)
        : 0.92 * reverse * remaining,
    ),
    (distance - 1) * 0.56,
  );
  // A small error is steered out in cruise too: dropping it for each degree switches the engines and the
  // power supply on and off.
  const steer = Math.abs(error) > Math.max(0.006, crossTrack) ? turn : 0;
  if (
    wanted > SHIP_FLIGHT_SPEED.forward &&
    straightCruise(
      { ...ship, omega: 0 },
      { sprint: true, turn: 0, throttle: 1 },
    )
  )
    return command("Cruising", steer, wanted / limit, true);
  return command(
    "Approach",
    Math.abs(error) > crossTrack ? turn : 0,
    Math.min(1, wanted / SHIP_FLIGHT_SPEED.forward),
  );
}

/** Something that stands still, without any free space around it. */
export type SolidPlace = Fix & { hullM: number };
/** So much farther out than the least it needs a ship stops beside something. */
const STOP_OUT_M = 20;
/**
 * Where a ship may stop: at the goal when that is free, else at the edge of what stands there: near
 * `to`, and on the side of the ship when that costs little. One rule for the helm, which knows the
 * place that the player wants to reach (`to`), and for the server, which only knows the goal.
 */
export function freeStop(
  ship: Fix,
  goal: Fix,
  solid: readonly SolidPlace[],
  /** Half the size of the ship, and any free space on top of it. */
  roomM: number,
  to: Fix = goal,
): Fix {
  const apart = (a: Fix, b: Fix) => Math.hypot(a.x - b.x, a.y - b.y),
    free = (at: Fix) => solid.every((o) => apart(at, o) >= o.hullM + roomM);
  if (free(goal)) return goal;
  let best = goal,
    shortest = Infinity;
  for (const o of solid) {
    // Only what is in the way, or touches it, has an edge that matters.
    if (apart(goal, o) > 3 * (o.hullM + roomM)) continue;
    const out = o.hullM + roomM + STOP_OUT_M;
    for (let i = 0; i < 72; i++) {
      const a = (i * Math.PI) / 36,
        at = { x: o.x + Math.cos(a) * out, y: o.y + Math.sin(a) * out },
        way = apart(ship, at) + 2 * apart(at, to);
      if (way < shortest && free(at)) {
        best = at;
        shortest = way;
      }
    }
  }
  return best;
}

/** Something solid to fly around, with the free space it wants included. */
export type RouteObstacle = Fix & {
  radius: number;
  /** For something with walls inside its circle, seen from there: the way to `outM` from its middle that
   * turns least from the way to the goal. Undefined when that one is open, or none is. */
  wayOut?: (from: Fix, goal: Fix, outM: number) => Fix | undefined;
};
/**
 * Where something that moves will be when the two come closest, if both fly on like this; undefined
 * when they already move apart. No farther ahead than `mostS`: by then it may fly elsewhere.
 */
export function meetingPlace(
  ship: Omit<RouteMotion, "heading" | "omega">,
  other: Omit<RouteMotion, "heading" | "omega">,
  mostS = 20,
): Fix | undefined {
  const vx = other.vx - ship.vx,
    vy = other.vy - ship.vy,
    closing = (ship.x - other.x) * vx + (ship.y - other.y) * vy;
  if (closing <= 0) return;
  const s = Math.min(mostS, closing / (vx * vx + vy * vy));
  return { x: other.x + other.vx * s, y: other.y + other.vy * s };
}
/** Room between a rock and the hull of a ship that a computer flies round it. */
export const ROCK_ROOM_M = 10;
export const pastRocks = (
  rocks: readonly RouteObstacle[],
  shipRadiusM: number,
): RouteObstacle[] =>
  rocks.map(({ x, y, radius }) => ({
    ...{ x, y },
    radius: radius + shipRadiusM + ROCK_ROOM_M,
  }));
const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** A leg passes this much farther out than the circle it goes around. */
const LEG_OUT = 1.15;
/** How far a leg goes on past the point where it touches that circle. */
const LEG_ON = 0.45;

/** The circle leaves the goal itself reachable: a ship may stop beside a station. */
const roomFor = (o: RouteObstacle, goal: Fix) => ({
  ...o,
  radius: Math.min(
    o.radius,
    Math.max(0, Math.hypot(goal.x - o.x, goal.y - o.y) - 1),
  ),
});
/** How far along the straight way from `from` to `to` it comes too close; undefined when clear. */
export function meets(from: Fix, to: Fix, o: RouteObstacle) {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    length = Math.hypot(dx, dy);
  if (!length || !o.radius) return;
  const along = ((o.x - from.x) * dx + (o.y - from.y) * dy) / length;
  // Always allow flying away from it.
  if (along <= 0) return;
  const at = Math.min(along, length);
  return Math.hypot(
    from.x + (dx / length) * at - o.x,
    from.y + (dy / length) * at - o.y,
  ) < o.radius
    ? along
    : undefined;
}

/** The next point on the way when something solid is in between; undefined: fly straight there. */
export function routeLeg(
  from: Fix,
  goal: Fix,
  obstacles: readonly RouteObstacle[],
): Fix | undefined {
  for (const o of obstacles)
    if (o.wayOut && Math.hypot(o.x - from.x, o.y - from.y) < o.radius) {
      const out = o.wayOut(from, goal, o.radius * LEG_OUT + 1);
      if (out) return out;
    }
  const around = obstacles.map((o) => roomFor(o, goal));
  let first: RouteObstacle | undefined,
    nearest = Infinity;
  for (const o of around) {
    const along = meets(from, goal, o);
    if (along !== undefined && along < nearest) {
      nearest = along;
      first = o;
    }
  }
  if (!first) return;
  const { x, y, radius } = first,
    cx = x - from.x,
    cy = y - from.y,
    distance = Math.hypot(cx, cy);
  // Rocks without a way for the ship between them are one: round all of them on the same side, or it turns
  // from one to the other and never gets past.
  const group = [first],
    way = Math.hypot(goal.x - from.x, goal.y - from.y);
  for (const a of group)
    for (const o of around)
      if (
        o.radius &&
        // Behind the goal it is not in the way.
        Math.hypot(o.x - from.x, o.y - from.y) - o.radius < way &&
        !group.includes(o) &&
        Math.hypot(a.x - o.x, a.y - o.y) < a.radius + o.radius
      )
        group.push(o);
  // Too close already: straight out first. Between two of them that would lead from one to the other.
  if (distance <= radius && group.length === 1) {
    const out = radius * LEG_OUT + 1,
      ux = distance ? -cx / distance : 1,
      uy = distance ? -cy / distance : 0;
    return { x: x + ux * out, y: y + uy * out };
  }
  const straight = Math.atan2(goal.y - from.y, goal.x - from.x);
  /** The way past all of them on one side, and how far it turns away from the goal. */
  const [left, right] = [1, -1].map((side) =>
    group
      .map((o) => {
        const far = Math.hypot(o.x - from.x, o.y - from.y),
          wide = Math.min(o.radius * LEG_OUT, (o.radius + far) / 2),
          bearing =
            Math.atan2(o.y - from.y, o.x - from.x) +
            side * Math.asin(Math.min(1, wide / (far || 1))),
          length = Math.sqrt(Math.max(0, far ** 2 - wide ** 2)) + wide * LEG_ON,
          turn = side * wrapAngle(bearing - straight);
        return {
          turn,
          x: from.x + Math.cos(bearing) * length,
          y: from.y + Math.sin(bearing) * length,
        };
      })
      .reduce((a, b) => (b.turn > a.turn ? b : a)),
  );
  // The shorter way round, unless something else stands there.
  const legs = left.turn <= right.turn ? [left, right] : [right, left],
    { x: toX, y: toY } =
      legs.find((to) =>
        around.every(
          (o) => group.includes(o) || meets(from, to, o) === undefined,
        ),
      ) ?? legs[0];
  return { x: toX, y: toY };
}

/** Lining up and speeding up before supercruise, and settling after it. */
const TRANSIT_EXTRA_SECONDS = 20;
/** A rough time left, for the display only. */
export function routeSeconds(
  distance: number,
  envelope: FlightEnvelope,
  inField: boolean,
) {
  if (inField) return distance / TRANSIT_SPEED + 5;
  if (distance >= AUTO_TRANSIT_DISTANCE)
    return distance / TRANSIT_SPEED + TRANSIT_EXTRA_SECONDS;
  const speed = cruiseSpeed(envelope),
    brake = Math.min(envelope.forward, envelope.reverse);
  if (!(speed > 0) || !(brake > 0)) return Infinity;
  return distance < speed ** 2 / brake
    ? 2 * Math.sqrt(distance / brake)
    : distance / speed + speed / brake;
}
