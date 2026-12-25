import { AUTO_TRANSIT_DISTANCE } from "@sidereal/sim/supercruise";
import { gameplayIntent } from "@sidereal/canvas-ui";
import {
  STANDARD_CRUISE_SPEED,
  SUPERCRUISE_SPEED,
} from "@sidereal/sim/flight-definition";
import {
  headingCaptureRate,
  straightCruise,
  type FlightEnvelope,
} from "@sidereal/sim/ifcs";
import { PREFAB_FLIGHT_PROFILE } from "@sidereal/sim/prefab-flight";
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";

type Fix = { x: number; y: number };
type Motion = Fix & { heading: number; omega: number; vx: number; vy: number };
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

/** Point-to-point pilot inputs only. Physics and the seat lease stay on the server. */
export function guidance(ship: Motion, goal: Fix, envelope: FlightEnvelope) {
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
  const tolerance =
    speed < 2 && distance > 50
      ? Math.min(0.003, Math.max(0.0005, crossTrack))
      : Math.max(0.018, crossTrack);
  // An inherited spin can cross the bearing even while the nose appears
  // aligned. Hold zero throttle until the opposite jets can arrest it.
  const braking = Math.min(
    profile.maxAngularAcceleration,
    ship.omega > 0 ? envelope.angularNegative : envelope.angularPositive,
  );
  if (
    Math.abs(error) > tolerance ||
    Math.abs(ship.omega) > 0.033 ||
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
  if (
    wanted > SHIP_FLIGHT_SPEED.forward &&
    straightCruise(ship, { sprint: true, turn: 0, throttle: 1 })
  )
    return command("Cruising", 0, wanted / limit, true);
  return command(
    "Approach",
    Math.abs(error) > crossTrack ? turn : 0,
    Math.min(1, wanted / SHIP_FLIGHT_SPEED.forward),
  );
}

/** Helm steps (50 ms) guidance may reuse its last command without a reading. */
const MISSING_READINGS = 15;
const TRANSIT_ATTEMPTS = 3;
const TRANSIT_RETRY_MS = 1000;

export function createAutopilot(now = () => performance.now()) {
  let target: (Fix & { scope: string }) | undefined,
    lease: string | undefined,
    stage: RouteStage | undefined,
    requestedSpeed = 0,
    transitRequested = false,
    attempts = 0,
    retryAt = 0,
    last: ReturnType<typeof guidance> | undefined,
    missing = 0;
  function cancel() {
    lease = undefined;
    transitRequested = false;
    attempts = retryAt = missing = 0;
    last = undefined;
    stage = undefined;
    requestedSpeed = 0;
  }
  return {
    get active() {
      return !!lease;
    },
    get requestedSpeed() {
      return requestedSpeed;
    },
    get stage() {
      return stage;
    },
    get waypoint() {
      return target;
    },
    set(scope: string, point: Fix | undefined) {
      cancel();
      target =
        point &&
        [point.x, point.y].every(
          (x) => Number.isFinite(x) && Math.abs(x) <= 1e9,
        )
          ? { scope, x: point.x, y: point.y }
          : undefined;
    },
    cancel,
    toggle(scope: string, relation: string | undefined) {
      if (lease || !relation || !target || scope !== target.scope) {
        cancel();
        return;
      }
      transitRequested = false;
      lease = relation;
      stage = "Aligning";
    },
    takeTransit(ship: Fix | undefined) {
      if (
        !lease ||
        !target ||
        !ship ||
        transitRequested ||
        now() < retryAt ||
        stage !== "Cruising" ||
        Math.hypot(target.x - ship.x, target.y - ship.y) < AUTO_TRANSIT_DISTANCE
      )
        return;
      transitRequested = true;
      attempts++;
      return target;
    },
    /** The server can refuse a run while the hull settles or power solves. Keep
     * the route and try again shortly. False means the route is over. */
    transitRefused() {
      if (!lease || attempts >= TRANSIT_ATTEMPTS) {
        cancel();
        return false;
      }
      transitRequested = false;
      retryAt = now() + TRANSIT_RETRY_MS;
      return true;
    },
    step(
      scope: string,
      relation: string | undefined,
      ship: Motion | undefined,
      envelope: FlightEnvelope | undefined,
      interrupt: boolean,
    ) {
      if (!lease) return;
      if (
        interrupt ||
        lease !== relation ||
        !target ||
        (scope && target.scope !== scope) ||
        (envelope && !canNavigate(envelope))
      ) {
        cancel();
        return;
      }
      if (!scope || !ship || !envelope) {
        if (!last || ++missing > MISSING_READINGS) {
          cancel();
          return;
        }
        return { ...last, turn: 0 };
      }
      missing = 0;
      const result = guidance(ship, target, envelope);
      requestedSpeed =
        result.throttle *
        (result.sprint ? cruiseSpeed(envelope) : SHIP_FLIGHT_SPEED.forward);
      stage = result.stage;
      last = result;
      if (stage === "Arrived") lease = undefined;
      return result;
    },
  };
}

// Windows own the keyboard while open. Only leaving active gameplay or
// taking over the controls interrupts an already engaged route.
export function flightInput(
  keys: Set<string>,
  seated: boolean,
  interior: boolean,
  suspended: boolean,
  windowOpen: boolean,
  sceneLoading = false,
  stick?: { readonly x: number; readonly y: number },
) {
  // Suppress input during visual restoration, but remember a held walk key.
  const blocked = suspended || windowOpen || sceneLoading;
  if (suspended || windowOpen || (sceneLoading && seated)) keys.clear();
  const intent = gameplayIntent(keys, seated, interior, blocked, stick);
  return {
    blocked,
    intent,
    interrupt: suspended || !!intent.turn || !!intent.throttle,
  };
}
