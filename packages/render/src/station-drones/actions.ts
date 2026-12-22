import { inventoryDefinition } from "@sidereal/content/inventory";
import { DRONES, type DroneType } from "@sidereal/sim/drones";
import type { CombatActionState } from "../combat-fx";
import type { DroneRow } from "./motion";

/** The game item whose shot a drone type uses. */
export const droneItemId = (type: string) =>
  Object.hasOwn(DRONES, type)
    ? (inventoryDefinition(DRONES[type as DroneType].weaponId)?.crewItemId ??
      null)
    : null;

/** Drone shots as combat actions, so they get the tracers, impacts and sounds
 * every other shot of the game has. */
export function droneActions(rows: readonly DroneRow[]): CombatActionState[] {
  return rows
    .filter((d) => Object.hasOwn(DRONES, d.droneType))
    .map((d) => {
      const rays = JSON.parse(d.raysJson) as [number, number, number][];
      return {
        characterId: d.id,
        definitionId: DRONES[d.droneType as DroneType].weaponId,
        crewItemId: droneItemId(d.droneType),
        mode: "beam",
        shotSequence: BigInt(d.shotSequence),
        points: rays.map(([x, y, struck]) => [x, y, struck, 1.3] as const),
        originX: d.x,
        originY: d.y,
        landX: 0,
        landY: 0,
        detonated: false,
        blastRadiusM: 0,
        reloadSequence: 0n,
        stunSequence: 0n,
      };
    });
}
