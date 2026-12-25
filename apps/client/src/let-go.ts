import { cruiseSpeed } from "@sidereal/sim/autopilot";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import { letGoPoint, letGoSeconds } from "@sidereal/sim/supercruise";

type Point = { x: number; y: number };

/** What the HUD and the map say about letting go now: where the ship comes out of supercruise or to a
 * stand, and with a goal ahead how long the pilot still has. */
export function letGoMark(
  ship: Point & { vx: number; vy: number; heading: number },
  envelope: FlightEnvelope,
  /** The running field, if any. */
  field?: { speed: number; ending: string },
  /** The waypoint or what is selected. A planet ends the field by itself. */
  goal?: Point,
) {
  const ceiling = cruiseSpeed(envelope),
    at = letGoPoint(ship, ceiling, envelope.reverse, field?.speed);
  if (!at) return;
  const left =
    field && goal && !field.ending
      ? letGoSeconds(ship, goal, ceiling, field.speed)
      : undefined;
  return {
    ...at,
    label: field ? "Comes out" : "Stops",
    ...(left === undefined
      ? {}
      : {
          lines: [
            left >= 1
              ? `Let go in ${Math.floor(left)} s`
              : left > -0.5
                ? "Let go now"
                : "Flies past the goal",
          ],
        }),
  };
}
