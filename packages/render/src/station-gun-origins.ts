/** Where the guns of a station (#490) fire from, for the weapon effects of ships.
 * Station frame of the renderer. The guns themselves are drawn elsewhere. */
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { StationPlan } from "@sidereal/content/station-plan";
import { stationServicesOf } from "@sidereal/content/station-services";
import { prefabComponentDefinition } from "@sidereal/sim/prefab-deck-objects";
import { gunFloorM, stationBatteries } from "@sidereal/sim/station-guns";
import { gunKitPiece, gunMuzzles, turretFor } from "./gun-kit";
import { muzzleSockets, type MountOrigin } from "./ship-activation";

const cache = new WeakMap<StationPlan, ReadonlyMap<string, MountOrigin>>();

export function stationGunOrigins(
  plan: StationPlan,
): ReadonlyMap<string, MountOrigin> {
  let origins = cache.get(plan);
  if (origins) return origins;
  const services = stationServicesOf(plan.id, plan.revision),
    batteries = services ? stationBatteries(plan, services) : [];
  origins = new Map(
    batteries.flatMap(({ arm, guns }) =>
      guns.flatMap(
        ({ mount, component, at, boresightRad }): [string, MountOrigin][] => {
          const box = prefabComponentDefinition(component)?.mount.envelopeM;
          if (!box) return [];
          const [min, max] = box,
            place = plan.outside?.find(({ id }) => id === arm),
            deck = place ? gunFloorM(plan, place) : 0,
            // The gun of the kit on its ring; a weapon that the kit lacks by its box.
            foot =
              deck +
              (gunKitPiece(turretFor(component) ?? "")?.sockets[
                "socket.gun"
              ]?.[1] ?? 0),
            muzzles = gunMuzzles(component).map(
              ([mx, my, mz]) => new Vector3(mx, foot + my, mz),
            ),
            y = muzzles[0]?.y ?? deck + min[2] + (max[2] - min[2]) * 0.62,
            tip = muzzles[0] ? -muzzles[0].z : max[0];
          return [
            [
              mount,
              {
                x: at[0],
                y,
                z: -at[1],
                deck,
                rest: boresightRad,
                tip,
                component,
                id: mount,
                sockets: muzzles.length
                  ? muzzles
                  : muzzleSockets(component, deck, y, tip),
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
