/** Puts giant asteroids into the world, and tells players of them (`giant-asteroids.ts`). */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  giantAsRow,
  giantsIn,
  nearbyGiants,
  type GiantRow,
} from "./giant-asteroids";
import { clearContents, layContents } from "./giant-contents";
import { releaseFreight } from "./giant-freight";
import type world from "./index";
import { removeShip } from "./pirate-ships";
import { shipMotionsIn, type ShipMotionRow } from "./ship-motion";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { bodiesChanged, vicinityOf } from "./ship-place";
import { spaceObserver } from "./shared-world-views";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

export function nearbyGiantsView(ctx: ReadContext) {
  if (!ctx.db.giantAsteroid.count()) return [];
  const origin = spaceObserver(ctx);
  if (!origin) return [];
  return nearbyGiants(
    ctx.db,
    origin.admitted.systemId,
    origin.fromShip ? vicinityOf(ctx.db, origin.center) : origin.point,
  );
}

/** Metres round it in which nobody may be, and no station may stand. */
const ROOM_M = 200,
  STATION_ROOM_M = 2_000;
/** Without a plan it takes the asteroid with this id away. */
export function setGiantAsteroid(
  ctx: Context,
  args: {
    operationId: string;
    id: string;
    systemId: string;
    x: number;
    y: number;
    shellJson: string;
    heartJson: string;
    contentsJson: string;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-giant-asteroid",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const old = db.giantAsteroid.id.find(args.id),
    wreck = db.giantAsteroidPlan.id.find(args.id)?.derelictId;
  // It neither comes nor goes round somebody, and it does not vanish before anybody's eyes.
  const free = ({
    systemId,
    x,
    y,
    radius,
  }: Pick<GiantRow, "systemId" | "x" | "y" | "radius">) => {
    const room = radius + ROOM_M;
    for (const ship of shipMotionsIn<ShipMotionRow>(db, systemId))
      if (Math.hypot(ship.x - x, ship.y - y) < room)
        throw new SenderError(`Ship ${ship.shipId} is there`);
    for (const body of db.evaBody.iter())
      if (
        body.systemId === systemId &&
        Math.hypot(body.x - x, body.y - y) < room
      )
        throw new SenderError("Somebody floats there");
  };
  if (old) {
    clearContents(ctx, old);
    if (wreck) releaseFreight(ctx, wreck);
    if (wreck && db.ship.id.find(wreck) && !removeShip(ctx, wreck))
      throw new SenderError("Somebody is aboard the ship that lies there");
    free(old);
  }
  if (args.shellJson || args.heartJson) {
    const { operationId: _operation, ...plan } = args;
    if (!db.worldSystem.id.find(args.systemId))
      throw new SenderError("Unknown star system");
    const row = giantAsRow({
      ...plan,
      version: ctx.timestamp.microsSinceUnixEpoch,
    });
    free(row);
    for (const host of db.stationPlanHost.by_system.filter(args.systemId))
      if (
        Math.hypot(host.x - row.x, host.y - row.y) <
        row.radius + STATION_ROOM_M
      )
        throw new SenderError("A station is too near");
    for (const { row: other } of giantsIn(db, args.systemId))
      if (
        other.id !== row.id &&
        Math.hypot(other.x - row.x, other.y - row.y) <
          row.radius + other.radius + ROOM_M
      )
        throw new SenderError("Another giant asteroid is there");
    db.giantAsteroid.id.delete(row.id);
    db.giantAsteroidPlan.id.delete(row.id);
    const { id, systemId, x, y, radius, version } = row,
      { shellJson, heartJson, walls, wallCells, contentsJson, backJson } = row;
    db.giantAsteroid.insert({ id, systemId, x, y, radius, version });
    // Installing a ship updates its area pass immediately and needs the walls already in place.
    const stored = db.giantAsteroidPlan.insert({
      ...{ id, shellJson, heartJson, walls, wallCells, contentsJson, backJson },
      derelictId: "",
    });
    const derelictId = layContents(ctx, row);
    if (derelictId) db.giantAsteroidPlan.id.update({ ...stored, derelictId });
  } else if (old) {
    db.giantAsteroid.id.delete(old.id);
    db.giantAsteroidPlan.id.delete(old.id);
  } else throw new SenderError("There is no such asteroid");
  bodiesChanged(db);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    ...{ kind, request },
    summaryJson: archiveJson({ id: args.id, on: !!args.shellJson }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
