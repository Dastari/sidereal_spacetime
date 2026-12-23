import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import { SHARED_SYSTEM_SEED } from "@sidereal/content/shared-system";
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
  // Public orbital service beacon at the shared berths. It has no walkable interior.
  if (
    motion.systemId === SHARED_SYSTEM_SEED.systemId &&
    Math.hypot(motion.x, motion.y) <= 150
  )
    return {
      shipId,
      stationId: "service:shared-berths",
      stationName: "Berth depot",
    };
}
