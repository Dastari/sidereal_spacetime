import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { SERVICE_DEPOTS } from "@sidereal/content/star-systems";
import { shipMotionOf } from "./ship-motion";
type Reader = Pick<ViewCtx<InferSchema<typeof world>>, "db">;
export function serviceStation(db: Reader["db"], shipId: string) {
  const motion = shipMotionOf(db, shipId);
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
