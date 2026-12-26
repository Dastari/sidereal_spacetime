import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { depotOf } from "@sidereal/content/star-systems";
import { SPATIAL_CELL_WIDTH_METERS } from "@sidereal/sim/spatial-cells";
import { shipMotionOf } from "./ship-motion";
import { remembers, VICINITY_STEP_M, vicinityOf } from "./ship-place";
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
export function serviceStation(
  db: Reader["db"],
  shipId: string,
  knownMotion?: ServiceMotion,
) {
  const depotIn = (systemId: string) =>
    depotOf(systemId, (id) => db.transitGateStructure?.gateId.find(id));
  // A station that people walk in serves whatever lies at one of its berths.
  const claim = berthClaimOf(db, shipId),
    host =
      claim?.phase === "docked"
        ? db.stationPlanHost?.stationId.find(claim.stationId)
        : undefined;
  if (host)
    return { shipId, stationId: host.stationId, stationName: host.name };
  // Inside views (`remembers(db)`), check coarse cell bounds before reading
  // `ship_world_motion` so open-space flight does not re-run `own_rearm_station`
  // at every 20 Hz step (#361).
  if (!knownMotion && remembers(db)) {
    const place = db.shipPlace?.shipId.find(shipId);
    const cell = place && db.shipCell?.shipId.find(shipId);
    if (place && cell) {
      let minX = Number(cell.cellX) * SPATIAL_CELL_WIDTH_METERS;
      let maxX = minX + SPATIAL_CELL_WIDTH_METERS;
      let minY = Number(cell.cellY) * SPATIAL_CELL_WIDTH_METERS;
      let maxY = minY + SPATIAL_CELL_WIDTH_METERS;
      // A ship somebody looks out of is known within a few metres: far less than a cell (#616).
      const near = vicinityOf(db, { ...place, x: NaN, y: NaN });
      if (Number.isFinite(near.x)) {
        minX = near.x - VICINITY_STEP_M;
        maxX = near.x + VICINITY_STEP_M;
        minY = near.y - VICINITY_STEP_M;
        maxY = near.y + VICINITY_STEP_M;
      }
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
        const depot = depotIn(place.systemId);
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
  const depot = depotIn(motion.systemId);
  if (
    depot &&
    Math.hypot(motion.x - depot.x, motion.y - depot.y) <= depot.radiusM
  )
    return { shipId, stationId: depot.id, stationName: depot.name };
}
