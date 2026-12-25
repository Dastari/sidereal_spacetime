import { actionText } from "@sidereal/canvas-ui/kit";
import { stationServicesOf } from "@sidereal/content/station-services";
import { worldToShip } from "@sidereal/sim/eva";
import { ammoStoreMount, gunsOfStation } from "@sidereal/sim/ship-ammo-store";
import {
  stationToWorld,
  type StationPose,
} from "@sidereal/sim/station-docking";
import { stationAmmoSockets } from "@sidereal/sim/station-guns";
import { hostedStation } from "@sidereal/sim/station-structure";
import { boxAt, type TipObject } from "./object-tip";

type Host = StationPose & {
  stationId: string;
  planId: string;
  planRevision: number;
};
/** The guns and magazines of a station that an arm reaches on a spacewalk. The server lists only those.
 * Everybody may look into them; only people with rights on the station load them. */
export function stationGunTips({
  containers,
  stations,
  ship,
}: {
  containers: Iterable<{ id: string; name: string; placedObjectId: string }>;
  stations: readonly Host[];
  /** The ship that the picture is drawn from. */
  ship: Parameters<typeof worldToShip>[0];
}): TipObject[] {
  return [...containers].flatMap((row): TipObject[] => {
    const stationId = gunsOfStation(row.placedObjectId),
      host = stationId && stations.find((s) => s.stationId === stationId),
      station = host && hostedStation(host),
      services =
        station && stationServicesOf(station.plan.id, station.plan.revision),
      mountId = ammoStoreMount(row.placedObjectId),
      socket =
        services &&
        stationAmmoSockets(station, services).find(
          (s) => s.mountId === mountId,
        );
    if (!host || !socket) return [];
    const { centreM, minM, maxM, floorM } = socket,
      [x, y] = worldToShip(ship, stationToWorld(host, centreM));
    return [
      {
        id: `station-gun:${row.id}`,
        name: row.name,
        note: "Station staff load it",
        box: boxAt(x, y, (maxM[0] - minM[0]) / 2, floorM, floorM + 2),
        // The box has the height of what it is, and the arm reaches from beside the hull.
        farOff: true,
        offers: [
          {
            id: "open-storage",
            verb: "crate",
            label: actionText("Open", row.name),
            distanceM: 0,
            reachM: 1,
            run: { kind: "container", id: row.id },
          },
        ],
      },
    ];
  });
}
