/** Which guns and magazines a plan station has, for the rules of `ship-ammo-stores.ts`. Reads only. */
import { stationServicesOf } from "@sidereal/content/station-services";
import { gunsOfStation } from "@sidereal/sim/ship-ammo-store";
import { stationAmmoSockets } from "@sidereal/sim/station-guns";
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { stationStructureFor } from "./station-plans";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
type Host = NonNullable<ReturnType<Db["stationPlanHost"]["stationId"]["find"]>>;

/** Every gun and magazine of a station with places for rounds. */
export function stationGunSockets(db: Db, host: Host) {
  const station = stationStructureFor(db, host),
    services =
      station && stationServicesOf(station.plan.id, station.plan.revision);
  return services ? stationAmmoSockets(station, services) : [];
}
/** What the rules for rounds need to know of the battery that a mount belongs to. */
export function stationGunParts(db: Db, shipId: string, mountId: string) {
  const stationId = gunsOfStation(shipId),
    host = stationId && db.stationPlanHost?.stationId.find(stationId),
    battery =
      host &&
      stationGunSockets(db, host).find((s) => s.mountId === mountId)?.battery;
  if (!battery) return undefined;
  return {
    shipId,
    definitions: battery.catalog,
    mounts: battery.mounts,
    installed: (id: string) => battery.components.get(id),
  };
}
export const stationGunBroken = (db: Db, shipId: string, mountId: string) =>
  !!db.stationPowerFault.id.find(`${gunsOfStation(shipId)}/broken/${mountId}`);
