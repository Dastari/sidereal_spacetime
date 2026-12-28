/** Guns that stand on a raised plate, because their barrels sweep over equipment beside them.
 * Drawing only: mounts, arcs and hits of the ship stay as they are. */
import type { AuthoredPrimitive } from "../prefab-ship/wayfarer-authored-study";

/** Metres by ship design and mount. `scripts/placed-geometry-moving.ts` finds what reaches into each other. */
const PLINTHS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // Two turrets side by side: one sweeps over the other.
  "fed.l.kestrel-plan": { "gun-b": 0.45 },
  // Its head otherwise sinks into the roof beside it.
  "fed.l.albatross-plan": { "tractor-s": 0.45 },
  // Over the edge of the drone bay, on the version with one.
  "fed.l.bastion": { flak: 0.3 },
  // Clear the sensor dish between the two forward mining heads.
  "ind.m.mule": { "drill-a": 0.65, "drill-b": 0.65 },
  // Their turning plates otherwise cut into the raised edge of the roof.
  "ind.m.mule-plan": { "drill-a": 0.35, "drill-b": 0.35 },
  "cry.m.shard-plan": { drill: 0.1 },
  // The forward muzzles otherwise point into the raised docking jaws.
  "rj.m.marauder-plan": { guns: 0.9 },
  // Over the missile pod beside it and the flak gun ahead of it.
  "rj.l.maw": { guns: 1.8 },
  // On the new hull it stands between the two long guns and over both; those stay under
  // the docking clamp.
  "rj.l.maw-plan": { flak: 1.3 },
  // Over the barrels of the autocannon beside it.
  "rj.s.jackal": { flak: 0.45 },
};
export const gunPlinth = (design: string, mount: string) =>
  PLINTHS[design]?.[mount] ?? 0;

/** Below this height the plate stays on the roof; all above it moves up, so its edges and lamps keep their shape. */
const BASE_M = 0.05;
export function raisePlate(
  plate: AuthoredPrimitive,
  by: number,
): AuthoredPrimitive {
  return {
    ...plate,
    positions: plate.positions.map((v, i) =>
      i % 3 === 1 && v > BASE_M ? v + by : v,
    ),
  };
}
