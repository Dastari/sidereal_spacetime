/**
 * The way of a supply ship from the jump gate to its station (#1441, wiki `Design/Features/Proposed/
 * Shop Stock and Deliveries`). While nobody is near, the ship is only a place on this way that follows
 * from the time; near a player it flies there itself (`packages/world/src/freighters.ts`). The last
 * metres to the berth belong to `station-delivery-ship.ts`, as before.
 */
import { SHIP_FLIGHT_SPEED } from "@sidereal/content/physical-definitions";
import { guidance, routeLeg, type RouteMotion } from "./autopilot";
import type { RouteObstacle } from "./autopilot";
import type { FlightEnvelope } from "./ifcs";
import { CAPTAIN } from "./ship-captain";
import { DELIVERY_SHIP } from "./station-delivery-ship";

type Fix = { x: number; y: number };

export const FREIGHTER = {
  /** What it needs on average on its way. It flies a little faster, so it makes up for a detour. */
  speedMps: SHIP_FLIGHT_SPEED.forward * 0.9,
  /** It waits at the end of its way for so long before the berth takes it. */
  spareS: 20,
  /** Free space it leaves to the station, beyond both hulls. */
  clearanceM: 60,
  /** So far beyond a corner it aims, to keep its speed there. */
  beyondM: 120,
  /** Its way begins this far from the middle of the jump gate, clear of every kind of gate. */
  gateM: 390,
  /** A player this near wakes it, and nobody may be so near that they see it appear. */
  callM: 1800,
  outOfSightM: 600,
  /** Nobody this near for so long: it is only a place on its way again. */
  aloneM: 2200,
  aloneS: 30,
  /** It has shaken off everybody. */
  lostSightM: 1000,
  lostSightS: 10,
  /** After an attack it comes this much later. */
  lateS: 30 * 60,
  /** The berth takes it over within this distance from the end of its way. */
  atM: 120,
  /** So long before the end of its way it must be there, or it says that it comes later. */
  checkS: 10,
  /** The least delay: the berth needs its notice once a minute. */
  delayS: 115,
  /** Its hull stays for so long. */
  wreckS: 30 * 60,
} as const;

/** From the start round everything solid to the end. */
export function freighterWay(
  from: Fix,
  to: Fix,
  solid: readonly RouteObstacle[],
): Fix[] {
  const way = [from];
  for (let i = 0; i < 6; i++) {
    const leg = routeLeg(way.at(-1)!, to, solid);
    if (!leg) break;
    way.push(leg);
  }
  return [...way, to];
}
const apart = (a: Fix, b: Fix) => Math.hypot(a.x - b.x, a.y - b.y);
/** Metres from this place to the end of the way that begins here. */
export const wayLeft = (way: readonly Fix[]) =>
  way.slice(1).reduce((sum, at, i) => sum + apart(way[i]!, at), 0);
/** Seconds before the arrival at which the berth takes it over: the scenery begins there. */
export const HANDOVER_S = DELIVERY_SHIP.wayInSeconds;

/** Where it is so many seconds before its arrival, and where its nose points. Undefined: it has not
 * come through the gate yet, or the berth has it. */
export function freighterAt(
  way: readonly Fix[],
  beforeS: number,
): (Fix & { heading: number }) | undefined {
  const flies = beforeS - HANDOVER_S;
  if (flies <= FREIGHTER.checkS) return;
  let left = Math.max(0, flies - FREIGHTER.spareS) * FREIGHTER.speedMps;
  if (left > wayLeft(way)) return;
  for (let i = way.length - 1; i > 0; i--) {
    const [a, b] = [way[i - 1]!, way[i]!],
      far = apart(a, b);
    if (left <= far && far) {
      const back = left / far;
      return {
        x: b.x + (a.x - b.x) * back,
        y: b.y + (a.y - b.y) * back,
        heading: Math.atan2(a.x - b.x, b.y - a.y),
      };
    }
    left -= far;
  }
}
/** The arrival, in seconds from now, of a ship that still has this far to go. */
export const arrivesInS = (leftM: number) =>
  Math.max(
    FREIGHTER.delayS,
    leftM / FREIGHTER.speedMps + FREIGHTER.spareS + HANDOVER_S,
  );

/** To the end of its way without the cruise drive, so that others can keep up with it. */
export function haulSteering(
  ship: RouteMotion,
  goal: Fix,
  envelope: FlightEnvelope,
  round: (goal: Fix) => Fix | undefined,
) {
  // It passes a corner on its way without stopping there: it aims a little beyond it.
  const corner = round(goal),
    far = corner && apart(corner, ship),
    on = far ? (far + FREIGHTER.beyondM) / far : 1,
    to = corner
      ? {
          x: ship.x + (corner.x - ship.x) * on,
          y: ship.y + (corner.y - ship.y) * on,
        }
      : goal;
  const { turn, throttle } = guidance(ship, to, {
    ...envelope,
    cruiseSpeed: SHIP_FLIGHT_SPEED.forward,
  });
  return { turn, throttle, sprint: false };
}
/** It cannot fly any more, so whoever is aboard leaves it. */
export const givesUp = (stuckS: number, mains: number) =>
  stuckS >= CAPTAIN.stuckS || mains <= 0;
