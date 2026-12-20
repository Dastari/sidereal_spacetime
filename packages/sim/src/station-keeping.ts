import type { DesiredMotion } from "./ifcs";
import type { Motion } from "./index";

/** Station-keeping guidance for an unmanned platform. It only requests motion:
 * the ship's own installed computer, powered actuators and propellant (through
 * the shared flight allocator) decide what is achieved. A missing computer, a
 * dead bus or an empty tank leaves the hull coasting with its real inertia. */
export const STATION_KEEPING = Object.freeze({
  /** Effective ballast against ramming, independent of the propulsion budget. */
  massFactor: 100,
  /** Requested approach acceleration used to shape the return speed. */
  accelerationMps2: 2,
  returnSpeedMps: 12,
  returnTurnRadps: 0.3,
  /** Beyond this the platform brakes and holds where it is. Never fly a heavy
   * hull home through traffic; an operator restores the berth explicitly. */
  leashM: 2000,
});
export interface StationBerth {
  x: number;
  y: number;
  heading: number;
}
const clamp = (n: number, limit: number) =>
  Math.max(-limit, Math.min(limit, n));

/** Desired velocity towards the berth pose. Motion and berth share one
 * reference point. The allocator bounds the actual change by real thrust. */
export function stationKeepingDesired(
  motion: Motion,
  berth: StationBerth,
): DesiredMotion {
  const k = STATION_KEEPING;
  const dx = berth.x - motion.x,
    dy = berth.y - motion.y,
    distance = Math.hypot(dx, dy);
  // sqrt(a * d) needs half the requested braking, leaving reserve for a shove.
  const speed =
    distance > 0.02 && distance <= k.leashM
      ? Math.min(
          k.returnSpeedMps,
          distance / 2,
          Math.sqrt(k.accelerationMps2 * distance),
        )
      : 0;
  const error = Math.atan2(
    Math.sin(berth.heading - motion.heading),
    Math.cos(berth.heading - motion.heading),
  );
  return {
    vx: speed && (dx / distance) * speed,
    vy: speed && (dy / distance) * speed,
    angularVelocity:
      Math.abs(error) > 0.001 ? clamp(error / 2, k.returnTurnRadps) : 0,
  };
}
