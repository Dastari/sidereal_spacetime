import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import { STATION_FUEL_POINTS } from "@sidereal/content/station-services";
import { SPATIAL_CELL_WIDTH_METERS } from "@sidereal/sim/spatial-cells";
import { shipMotionOf } from "./ship-motion";
import { remembers } from "./ship-place";
import { berthClaimOf } from "./station-berths";
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
type ServiceMotion = {
  systemId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
};
function cellMayOverlapCircle(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  cx: number,
  cy: number,
  radius: number,
): boolean {
  const dx = cx < minX ? minX - cx : cx > maxX ? cx - maxX : 0;
  const dy = cy < minY ? minY - cy : cy > maxY ? cy - maxY : 0;
  return dx * dx + dy * dy <= radius * radius;
}
/** The station that holds this ship, when it has a fuel point. */
function fuelPoint(db: Reader["db"], shipId: string) {
  const claim = berthClaimOf(db, shipId),
    host =
      claim?.phase === "docked"
        ? db.stationPlanHost?.stationId.find(claim.stationId)
        : undefined;
  if (host && STATION_FUEL_POINTS.has(host.planId))
    return { shipId, stationId: host.stationId, stationName: host.name };
}
export function serviceStation(
  db: Reader["db"],
  shipId: string,
  knownMotion?: ServiceMotion,
) {
  const docked = fuelPoint(db, shipId);
  if (docked) return docked;
  // Inside views (`remembers(db)`), check coarse cell bounds before reading
  // `ship_world_motion` so open-space flight does not re-run `own_rearm_station`
  // at every 20 Hz step (#361).
  if (!knownMotion && remembers(db)) {
    const place = db.shipPlace?.shipId.find(shipId);
    const cell = place && db.shipCell?.shipId.find(shipId);
    if (place && cell) {
      const minX = Number(cell.cellX) * SPATIAL_CELL_WIDTH_METERS;
      const maxX = minX + SPATIAL_CELL_WIDTH_METERS;
      const minY = Number(cell.cellY) * SPATIAL_CELL_WIDTH_METERS;
      const maxY = minY + SPATIAL_CELL_WIDTH_METERS;
      let nearAny = false;
      for (const station of db.stationInstance.by_system.filter(
        place.systemId,
      )) {
        if (station.lifecycle !== "active") continue;
        if (
          cellMayOverlapCircle(
            minX,
            maxX,
            minY,
            maxY,
            station.x,
            station.y,
            station.dockingRadiusM,
          )
        ) {
          nearAny = true;
          break;
        }
      }
      if (!nearAny) {
        const depot = SERVICE_DEPOTS[place.systemId];
        if (
          depot &&
          cellMayOverlapCircle(
            minX,
            maxX,
            minY,
            maxY,
            depot.x,
            depot.y,
            depot.radiusM,
          )
        ) {
          nearAny = true;
        }
      }
      if (!nearAny) return;
    }
  }
  const motion = knownMotion ?? shipMotionOf(db, shipId);
  if (!motion || !(Math.hypot(motion.vx, motion.vy) <= 1)) return;
  let best:
    { stationId: string; stationName: string; distance: number } | undefined;
  for (const station of db.stationInstance.by_system.filter(motion.systemId)) {
    if (station.lifecycle !== "active") continue;
    const distance = Math.hypot(motion.x - station.x, motion.y - station.y);
    if (
      distance <= station.dockingRadiusM &&
      (!best || distance < best.distance)
    )
      best = {
        stationId: station.stationId,
        stationName: station.name,
        distance,
      };
  }
  if (best)
    return { shipId, stationId: best.stationId, stationName: best.stationName };
  const depot = SERVICE_DEPOTS[motion.systemId];
  if (
    depot &&
    Math.hypot(motion.x - depot.x, motion.y - depot.y) <= depot.radiusM
  )
    return { shipId, stationId: depot.id, stationName: depot.name };
}
