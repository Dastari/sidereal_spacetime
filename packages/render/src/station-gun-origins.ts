/** Where the guns of a station (#490) fire from, for the weapon effects of ships.
 * Station frame of the renderer. The guns themselves are drawn elsewhere. */
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationServicesOf } from "@sidereal/content/station-services";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { stationBatteries } from "@sidereal/sim/station-guns";
import { muzzleSockets, type MountOrigin } from "./ship-activation";

/** Top of a turret arm's platform, metres. */
export const STATION_ARM_TOP_M = 1.9;
const cache = new WeakMap<StationPlan, ReadonlyMap<string, MountOrigin>>();

export function stationGunOrigins(
  plan: StationPlan,
): ReadonlyMap<string, MountOrigin> {
  let origins = cache.get(plan);
  if (origins) return origins;
  const services = stationServicesOf(plan.id, plan.revision),
    batteries = services ? stationBatteries(plan, services) : [];
  origins = new Map(
    batteries.flatMap(({ guns }) =>
      guns.flatMap(
        ({ mount, component, at, boresightRad }): [string, MountOrigin][] => {
          const box = prefabComponentDefinition(component)?.mount.envelopeM;
          if (!box) return [];
          const [min, max] = box,
            deck = STATION_ARM_TOP_M,
            y = deck + min[2] + (max[2] - min[2]) * 0.62;
          return [
            [
              mount,
              {
                x: at[0],
                y,
                z: -at[1],
                deck,
                rest: boresightRad,
                tip: max[0],
                component,
                id: mount,
                sockets: muzzleSockets(component, deck, y, max[0]),
              },
            ],
          ];
        },
      ),
    ),
  );
  cache.set(plan, origins);
  return origins;
}
