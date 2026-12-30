import { starRadiation, type StarTraits } from "@sidereal/content/stars";
import { cruiseSpeed, meets } from "@sidereal/sim/autopilot";
import type { FlightEnvelope } from "@sidereal/sim/ifcs";
import { onPlane } from "@sidereal/sim/rock-bands";
import { letGoPoint, letGoSeconds, warnedWay } from "@sidereal/sim/supercruise";

type Point = { x: number; y: number };

/** Only a radiating star ends a supercruise field by itself; planets and moons are scenery. */
export const bodyEndsSupercruise = (
  body: { kind: string; appearance?: string; star?: StarTraits } | undefined,
) =>
  !!body && body.kind === "star" && !!starRadiation(body.appearance, body.star);

/** Switched off by the owner on 2026-12-27: it jumped while the ship moved and its sign was not
 * understood. The code stays for a better version. A rock in the way is still marked. */
const STOP_MARK: boolean = false;

const seconds = (left: number) =>
  left < 100 ? `${Math.floor(left)} s` : `${Math.round(left / 60)} min`;

/** What the HUD and the map say about letting go now: where the ship comes out of supercruise or to a
 * stand, with a goal ahead how long the pilot still has, and in ordinary flight a rock in the way. */
export function letGoMark(
  ship: Point & { vx: number; vy: number; heading: number },
  envelope: FlightEnvelope,
  {
    field,
    goal,
    rocks = [],
    rockDistanceM,
    radiusM = 0,
    stopMark = STOP_MARK,
  }: {
    /** The running field, if any. */
    field?: { speed: number; ending: string };
    /** The waypoint or what is selected. A radiating star ends the field by itself. */
    goal?: Point;
    /** The ordinary picture and the separate warning from the flight computer. */
    rockDistanceM?: number;
    rocks?: Iterable<Point & { radius: number; height?: number }>;
    /** Of the ship itself. */
    radiusM?: number;
    /** Mark in ordinary flight where the ship would stop. */
    stopMark?: boolean;
  },
) {
  const ceiling = cruiseSpeed(envelope),
    at = letGoPoint(ship, ceiling, envelope, field?.speed);
  if (!at) return;
  if (!field) {
    if (rockDistanceM !== undefined)
      return {
        ...at,
        label: "Stops",
        alert: true,
        lines: [`Rock in the way · ${rockDistanceM} m`],
      };
    const way = warnedWay(ship, ceiling, envelope)!;
    for (const { x, y, radius, height = 0 } of rocks)
      if (
        onPlane({ height, radius }) &&
        meets(ship, way, { x, y, radius: radius + radiusM }) !== undefined
      )
        return {
          ...{ ...at, label: "Stops", alert: true },
          lines: ["Rock in the way"],
        };
    return stopMark ? { ...at, label: "Stops" } : undefined;
  }
  const left =
    goal && !field.ending
      ? letGoSeconds(ship, goal, ceiling, field.speed)
      : undefined;
  return {
    ...{ ...at, label: "Comes out" },
    ...(left === undefined
      ? {}
      : {
          lines: [
            left >= 1
              ? `Let go in ${seconds(left)}`
              : left > -0.5
                ? "Let go now"
                : "Flies past the goal",
          ],
        }),
  };
}
