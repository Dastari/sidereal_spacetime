/** The berth is a real pair of collars, or clear space alongside the core
 * when both locks are occupied. The same check runs before payment and launch. */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { EvaShipModel, P2 } from "@sidereal/sim/eva";
import { computeDockedPoseB } from "@sidereal/sim/eva-docking";
import { convexPieces } from "@sidereal/sim/collision";
import { positiveOverlap } from "@sidereal/sim/layout-geometry";
import { G } from "@sidereal/content/construction-grammar";
import { DOCK_PILOT } from "@sidereal/sim/dock-pilot";
import { homePadId } from "@sidereal/content/home-pad";
import { blocksPad } from "./home-pad";
import { rockInCircle } from "./asteroid-fields";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf, shipMotionsIn, type ShipMotionRow } from "./ship-motion";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Pose = Pick<ShipMotionRow, "x" | "y" | "heading">;
export type HomeBerth = Pose & {
  systemId: string;
  stationEntryId?: string;
  entryId?: string;
};
export const NO_BUILD_ROOM =
  "This hull needs more clear space beside the station. Free a collar or move nearby ships.";

// Work relative to the station so the separation test also works far from the origin.
function parts(model: EvaShipModel, pose: Pose, origin: Pose) {
  const c = Math.cos(pose.heading),
    s = Math.sin(pose.heading);
  return model.hull
    .flatMap((part) => convexPieces(part.outline))
    .map((poly) =>
      poly.map(([x, y]): P2 => [
        pose.x - origin.x + x * c - y * s,
        pose.y - origin.y + x * s + y * c,
      ]),
    );
}

export function homeBerth(
  db: Db,
  stationId: string,
  ship: EvaShipModel,
): HomeBerth | undefined {
  const host = shipMotionOf<ShipMotionRow>(db, stationId),
    station = shipPrefabBinding(db, stationId)?.eva;
  if (!host || !station) return;
  const { systemId } = host;
  const locks = station.entries.filter(
    (e) =>
      e.airlock &&
      !db.shipDockingLink.collarAKey.find(stationId + "/" + e.id) &&
      !db.shipDockingLink.collarBKey.find(stationId + "/" + e.id),
  );
  const candidates: HomeBerth[] = [];
  for (const lock of locks)
    for (const door of ship.entries) {
      if (!door.airlock) continue;
      const { x, y, heading } = computeDockedPoseB(host, lock, door);
      candidates.push({
        systemId,
        x,
        y,
        heading,
        stationEntryId: lock.id,
        entryId: door.id,
      });
    }
  // A separate anchorage remains accessible by EVA when the locks are busy.
  const distance = station.radiusM + ship.radiusM + DOCK_PILOT.clearM;
  for (const turn of [0, Math.PI, Math.PI / 2, -Math.PI / 2]) {
    const heading = host.heading + turn;
    candidates.push({
      systemId,
      x: host.x + distance * Math.cos(heading),
      y: host.y + distance * Math.sin(heading),
      heading,
    });
  }
  // Reject distant ships before resolving their prefabs. Allow a whole
  // XL plan beyond the furthest candidate in either direction.
  const bound =
    Math.max(
      ...candidates.map((at) => Math.hypot(at.x - host.x, at.y - host.y)),
    ) +
    ship.radiusM +
    2 * Math.hypot(...G.blueprintSizeClasses.XL.maxCells);
  const solids = [{ model: station, pose: host }];
  for (const pose of shipMotionsIn<ShipMotionRow>(db, systemId)) {
    if (
      pose.shipId === stationId ||
      Math.hypot(pose.x - host.x, pose.y - host.y) > bound
    )
      continue;
    const model = shipPrefabBinding(db, pose.shipId)?.eva;
    if (model) solids.push({ model, pose });
  }
  const obstacles = solids.map(({ model, pose }) => ({
    pose,
    radius: model.radiusM,
    shape: () => parts(model, pose, host),
  }));
  const pad = db.stationPlanHost.stationId.find(homePadId(stationId));
  return candidates.find((at) => {
    if (pad && blocksPad(pad, at, ship.radiusM)) return false;
    if (rockInCircle(db, systemId, at, ship.radiusM)) return false;
    const hull = parts(ship, at, host);
    return !obstacles.some(
      ({ pose, radius, shape }) =>
        Math.hypot(at.x - pose.x, at.y - pose.y) < radius + ship.radiusM &&
        shape().some((a) => hull.some((b) => positiveOverlap(a, b))),
    );
  });
}
