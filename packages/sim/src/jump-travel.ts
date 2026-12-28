/**
 * How long a ship is in hyperspace (#248): the same for a gate and for a ship's own drive, on the server
 * and in the client. Owner, 25 December 2026: it follows the distance, 10 to 15 seconds between near
 * systems. The longest time is ours.
 */
import { tunedRow } from "@sidereal/content/economy-factors";
export const ARRIVAL_RULES = tunedRow(
  "jump-arrival",
  "Jump travel",
  { grace: 2 },
  { grace: ["Maximum wait for the scene", "s", 0, 3, 1] },
);
const SHORTEST_S = 6,
  /** For each million km, squared: near systems stay near, and far ones are felt. */
  FARTHER_S = 6.2,
  LONGEST_S = 45;

/** Seconds between the place where the ship goes in and the one where it comes out. */
export function jumpTravelSeconds(distanceM: number): number {
  const millionKm = Math.max(0, distanceM || 0) / 1e9;
  return Math.min(LONGEST_S, SHORTEST_S + FARTHER_S * millionKm ** 2);
}
export const jumpTravelMicros = (distanceM: number): bigint =>
  BigInt(Math.round(jumpTravelSeconds(distanceM) * 1e6));
