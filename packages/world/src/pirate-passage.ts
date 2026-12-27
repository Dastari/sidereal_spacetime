import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import { worldToStation } from "@sidereal/sim/station-docking";
import { berthRoute, nearestAlong } from "@sidereal/sim/station-lanes";
import type { StationPlan } from "@sidereal/content/station-plan";
import type world from "./index";
import { stationStructureFor } from "./station-plans";
import { stationKnownTo } from "./station-near";
import { shipMotionOf, type ShipMotionRow } from "./ship-motion";
import { shipIdentifies } from "./space-witness";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Point = { x: number; y: number };
/** Beside the outer end of a lane, so far out, ships wait without lying in the way of others (m). */
export const PASSAGE_WAIT_M = 65;
const lanes = new WeakMap<StationPlan, ReturnType<typeof berthRoute>[]>();
/** The lamps use exactly these polylines in both directions. New pilots wake up where ships wait. */
export function inPassage(
  plan: StationPlan,
  host: Point & { heading: number },
  ship: Point,
) {
  let paths = lanes.get(plan);
  if (!paths) {
    paths = plan.berths.map((b) => berthRoute(plan, b.id));
    lanes.set(plan, paths);
  }
  const p = worldToStation(host, [ship.x, ship.y]);
  return paths.some(
    (path) =>
      path &&
      (nearestAlong(path.inbound, p).distance <= path.lane.width / 2 ||
        Math.hypot(p[0] - path.inbound[0]![0], p[1] - path.inbound[0]![1]) <=
          PASSAGE_WAIT_M),
  );
}
export function onPirateApproach(
  db: Context["db"],
  ship: Point & { systemId: string; shipId: string },
) {
  const host = db.stationPlanHost?.stationId.find("nelcynda");
  if (
    !host ||
    host.stage === "off" ||
    host.planId !== "nelcynda" ||
    host.systemId !== ship.systemId
  )
    return false;
  if (host.stage !== "public") {
    const owner = db.ship.id.find(ship.shipId)?.owner;
    if (!owner || !stationKnownTo(db, host, owner)) return false;
  }
  const port = stationStructureFor(db, host);
  return !!port && inPassage(port.plan, host, ship);
}
/** Each captain remembers only the guns they saw go off, until the ship leaves the route.
 * A miss does not become a damage or bounty attribution. */
export function passageShot(ctx: Context, shipId: string) {
  const { db } = ctx;
  if (!db.pirateShip?.count() || db.pirateShip.shipId.find(shipId)) return;
  const ship = shipMotionOf<ShipMotionRow>(db, shipId);
  if (!ship || !onPirateApproach(db, ship)) return;
  for (const observer of [...db.pirateShip.iter()]) {
    if (
      observer.stage === "beaten" ||
      observer.laneShooters.includes(shipId) ||
      !shipIdentifies(ctx, observer.shipId, shipId)
    )
      continue;
    db.pirateShip.shipId.update({
      ...observer,
      laneShooters: [...observer.laneShooters, shipId],
    });
  }
}
