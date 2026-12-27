import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { GUN_PLATFORM } from "@sidereal/sim/gun-platform";
import { SPACE_DISCOVERY_RADIUS_METERS } from "@sidereal/sim/spatial-cells";
import { stationServicesOf } from "@sidereal/content/station-services";
import type world from "./index";
import { shipMotionOf } from "./ship-motion";
import { distanceToStation } from "./station-near";
import { stationStructureFor } from "./station-plans";
import { changeStationFault } from "./station-power";

type Context = ReducerCtx<InferSchema<typeof world>>;

export function repairsDue(ctx: Context, shipId: string, hull = false) {
  const cutoff =
    ctx.timestamp.microsSinceUnixEpoch - BigInt(GUN_PLATFORM.refitMs) * 1000n;
  let damaged = false;
  for (const rows of [
    ctx.db.shipComponentDamage?.by_ship?.filter(shipId),
    hull ? ctx.db.shipVoxelDamage?.by_ship.filter(shipId) : undefined,
  ]) {
    for (const row of rows ?? []) {
      if (row.updatedMicros > cutoff) return false;
      damaged = true;
    }
  }
  return damaged;
}

export function nobodyNear(
  { db }: Context,
  systemId: string,
  near: (point: { x: number; y: number }) => boolean,
  stationId?: string,
) {
  for (const body of db.evaBody.iter())
    if (body.systemId === systemId && near(body)) return false;
  for (const actor of db.character.iter()) {
    if (!actor.connected) continue;
    if (
      stationId &&
      (actor.shipId === stationId ||
        db.stationVisit.characterId.find(actor.id)?.stationId === stationId)
    )
      return false;
    const ship = shipMotionOf(db, actor.shipId);
    if (ship?.systemId === systemId && near(ship)) return false;
  }
  return true;
}

/** Only plan stations. A player's built station pays for its own repairs.
 * Leave faults set by an operator and undamaged equipment alone. */
export function refitStationBatteries(ctx: Context) {
  const { db } = ctx;
  for (const host of db.stationPlanHost?.iter() ?? []) {
    const { stationId, systemId } = host,
      id = "station:" + stationId;
    if (host.stage === "off" || !repairsDue(ctx, id)) continue;
    const station = stationStructureFor(db, host);
    const service =
      station && stationServicesOf(station.plan.id, station.plan.revision);
    if (
      !service ||
      !nobodyNear(
        ctx,
        systemId,
        (p) =>
          distanceToStation(db, host, p) <
          SPACE_DISCOVERY_RADIUS_METERS + GUN_PLATFORM.refitClearM,
        stationId,
      )
    )
      continue;
    for (const row of [...db.shipComponentDamage.by_ship.filter(id)]) {
      const mount = service.equipment.find(
        (e) =>
          "equipment:" + e.id === row.objectId &&
          e.component === row.componentId,
      );
      if (!mount) continue;
      if (row.hp <= 0)
        changeStationFault(ctx, stationId, "broken", mount.id, false);
      db.shipComponentDamage.id.delete(row.id);
    }
  }
}
