import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { rockInCircle } from "./asteroid-fields";
import { onPlane } from "@sidereal/sim/rock-bands";
import { shipMotionsIn } from "./ship-motion";
import { shipPrefabBinding } from "./ship-logic";
import {
  type JumpArrivalObstacle,
  chooseJumpArrivalPoint,
  JUMP_DRIVE_ARRIVAL_MAX_OFFSET_M,
} from "@sidereal/sim/jump-drive";
import { MAX_SPACE_COORDINATE_METERS } from "@sidereal/sim/spatial-cells";

type Context = ReducerCtx<InferSchema<typeof world>>;
const DEFAULT_SHIP_RADIUS_M = 20;
/** So much space stays between the hulls of a convoy when it comes out. One ship is out a moment
 * before the other and flies on, so the last look before that asks for less. */
export const CONVOY_GAP_M = 40;
export function shipRadiusOf(
  db: Pick<Context["db"], "constructionInstance">,
  shipId: string,
): number {
  return shipPrefabBinding(db, shipId)?.eva.radiusM ?? DEFAULT_SHIP_RADIUS_M;
}

export function arrivalObstaclesIn(
  db: Pick<
    Context["db"],
    | "shipWorldMotion"
    | "constructionInstance"
    | "stationPlanHost"
    | "transitGateStructure"
    | "systemBody"
    | "bodyWorldMotion"
    | "fieldAsteroid"
  >,
  systemId: string,
  selfShipId: string,
  /** The ships of its convoy come out beside it: they only must not touch. */
  convoy: readonly string[] = [],
): JumpArrivalObstacle[] {
  const obstacles: JumpArrivalObstacle[] = [];
  for (const other of shipMotionsIn(db, systemId)) {
    if (other.shipId === selfShipId) continue;
    obstacles.push({
      x: other.x,
      y: other.y,
      clearanceM:
        shipRadiusOf(db, other.shipId) +
        (convoy.includes(other.shipId) ? CONVOY_GAP_M / 8 : 150),
    });
  }
  for (const host of db.stationPlanHost.by_system.filter(systemId)) {
    if (host.stage === "off") continue;
    obstacles.push({ x: host.x, y: host.y, clearanceM: 450 });
  }
  for (const gate of db.transitGateStructure.by_system.filter(systemId)) {
    obstacles.push({ x: gate.x, y: gate.y, clearanceM: 450 });
  }
  for (const body of db.systemBody.by_system.filter(systemId)) {
    const at = db.bodyWorldMotion.bodyId.find(body.id);
    if (!at) continue;
    obstacles.push({ x: at.x, y: at.y, clearanceM: body.radius + 500 });
  }
  for (const rock of db.fieldAsteroid.by_system.filter(systemId)) {
    if (!onPlane(rock)) continue;
    obstacles.push({ x: rock.x, y: rock.y, clearanceM: rock.radius + 100 });
  }
  return obstacles;
}

/** No rock of an asteroid field within 100 m of the ship. */
export const freeOfRocks =
  (db: Context["db"], systemId: string, shipRadiusM: number) =>
  (at: { x: number; y: number }) =>
    !rockInCircle(db, systemId, at, shipRadiusM + 100);

/** Recheck at arrival, including anyone who moved during the jump. Never widen the
 * search past 5 km as a drive can. The gate still has its ordinary emergency exit. */
export function wildArrival(
  db: Context["db"],
  shipId: string,
  sequence: bigint,
  gate: { systemId: string; x: number; y: number; gateId: string },
) {
  const radius = shipRadiusOf(db, shipId);
  const obstacles = arrivalObstaclesIn(db, gate.systemId, shipId);
  for (const body of db.evaBody.iter())
    if (body.systemId === gate.systemId)
      obstacles.push({ x: body.x, y: body.y, clearanceM: 1 });
  const clear = freeOfRocks(db, gate.systemId, radius);
  for (let attempt = 0; attempt < 4; attempt++) {
    const point = chooseJumpArrivalPoint(
      [gate.gateId, shipId, sequence, attempt].join(":"),
      gate,
      gate,
      obstacles,
      radius,
      (at) =>
        Math.abs(at.x) <= MAX_SPACE_COORDINATE_METERS &&
        Math.abs(at.y) <= MAX_SPACE_COORDINATE_METERS &&
        Math.hypot(at.x - gate.x, at.y - gate.y) <=
          JUMP_DRIVE_ARRIVAL_MAX_OFFSET_M &&
        clear(at),
    );
    if (point) return point;
  }
}
