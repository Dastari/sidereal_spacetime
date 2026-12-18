import { gameplayIntent } from "@sidereal/canvas-ui";
import {
  CRUISE_SPEED_FACTOR,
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
export const cruiseSpeed = SHIP_FLIGHT_SPEED.forward * CRUISE_SPEED_FACTOR;
export function parseFlightEnvelope(
  json: string | undefined,
): FlightEnvelope | undefined {
  if (!json) return;
  try {
    const e = JSON.parse(json);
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
  // Reserve margin for sampling delay and lateral correction. Throttle is a fraction
  // of the currently requested velocity envelope, never an impulse.
  const wanted = Math.min(
    cruiseSpeed,
    Math.sqrt(
      0.92 *
        Math.min(profile.maxAcceleration, envelope.reverse) *
        Math.max(0, distance - 2),
    ),
    (distance - 1) * 0.56,
  );
  if (
    wanted > SHIP_FLIGHT_SPEED.forward &&
    straightCruise(ship, { sprint: true, turn: 0, throttle: 1 })
  )
    return command("Cruising", 0, wanted / cruiseSpeed, true);
  return command(
    "Approach",
    Math.abs(error) > crossTrack ? turn : 0,
    Math.min(1, wanted / SHIP_FLIGHT_SPEED.forward),
  );
}

export function createAutopilot() {
  let target: (Fix & { scope: string }) | undefined,
    lease: string | undefined,
    stage: RouteStage | undefined,
    requestedSpeed = 0;
  function cancel() {
    lease = undefined;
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
      lease = relation;
      stage = "Aligning";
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
        target?.scope !== scope ||
        !ship ||
        !canNavigate(envelope)
      ) {
        cancel();
        return;
      }
      const result = guidance(ship, target, envelope);
      requestedSpeed =
        result.throttle *
        (result.sprint ? cruiseSpeed : SHIP_FLIGHT_SPEED.forward);
      stage = result.stage;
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
) {
  const blocked = suspended || windowOpen;
  if (blocked) keys.clear();
  const intent = gameplayIntent(keys, seated, interior, blocked);
  return {
    blocked,
    intent,
    interrupt: suspended || !!intent.turn || !!intent.throttle,
  };
}
