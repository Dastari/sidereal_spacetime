/** Guns that stand on a raised plate, because their barrels sweep over a lower gun beside them.
 * Drawing only: mounts, arcs and hits of the ship stay as they are. */
import type { AuthoredPrimitive } from "../prefab-ship/wayfarer-authored-study";
import { SHIP_GUN_FOOT_M } from "./pieces";

/** Metres by ship design and mount. gun-lamps.test.ts lists the guns that reach each other. */
const PLINTHS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  "rj.l.maw": { guns: 0.7 },
};
export const gunPlinth = (design: string, mount: string) =>
  PLINTHS[design]?.[mount] ?? 0;

/** The plate of the mount drawn higher, from the roof up. */
export function raisePlate(
  plate: AuthoredPrimitive,
  by: number,
): AuthoredPrimitive {
  const share = 1 + by / SHIP_GUN_FOOT_M;
  return {
    ...plate,
    positions: plate.positions.map((v, i) =>
      i % 3 === 1 && v > 0 ? v * share : v,
    ),
  };
}
