/**
 * Ships of the Common Watch at a station (#490). An operator parks one at a
 * berth: it has no crew, belongs to the server, keeps its doors shut and is held
 * there by the station's clamps. Nobody can board or fly it.
 */
import { SenderError } from "spacetimedb/server";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { WATCH_SHIPS } from "@sidereal/content/prefabs";
import { shipName } from "@sidereal/content/display-names";
import { motionInWorld, stationToWorld } from "@sidereal/sim/station-docking";
import { installPrefabShip } from "./prefab-ship-authority";
import {
  archiveJson,
  archiveRow,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { updateShipWorldPose } from "./eva-docking";
import { isWatchShip } from "./faction-relations";
import { shipPrefabBinding } from "./ship-logic";
import { settleShipMotion, shipMotionOf } from "./ship-motion";
import { dropCompactShown, settleShip } from "./ship-running";
import { WIPED_SHIP_TABLES } from "./ship-wipe";
import { berthTraffic, shipDockingProfile } from "./station-berths";
import { fitOf, freshClaim, obstructed, reserve } from "./station-docking";
import { stationStructureFor } from "./station-plans";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Row = Record<string, unknown>;
/** Columns that name a ship or something installed on it. */
const KEYS = [
  "id",
  "shipId",
  "instanceId",
  "deckId",
  "objectId",
  "stationId",
  "bodyId",
];

export function parkWatchShip(
  ctx: Context,
  args: {
    operationId: string;
    prefabId: string;
    stationId: string;
    berthId: string;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "park-watch-ship",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const design = WATCH_SHIPS.find(({ id }) => id === args.prefabId);
  if (!design) throw new SenderError("Not a ship of the Common Watch");
  const host = db.stationPlanHost.stationId.find(args.stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  if (!host || !plan) throw new SenderError("No such station");
  const { taken, closed } = berthTraffic(db, host.stationId);
  if (taken.has(args.berthId) || closed.has(args.berthId))
    throw new SenderError("That berth is taken or closed");
  const { shipId } = installPrefabShip(
    ctx,
    undefined,
    {
      prefabId: args.prefabId,
      name: shipName(design),
      pose: {
        kind: "at",
        systemId: host.systemId,
        x: host.x,
        y: host.y,
        heading: 0,
      },
    },
    { boardActor: false },
  );
  // The berth decides where it lies; any failure from here takes the ship back.
  const binding = shipPrefabBinding(db, shipId),
    fit = binding && fitOf(plan, args, shipDockingProfile(binding));
  if (!fit) throw new SenderError("That berth does not fit this ship");
  if (obstructed(ctx, host, fit, shipId, binding.eva.radiusM))
    throw new SenderError("Another ship is in the way");
  updateShipWorldPose(
    ctx,
    shipMotionOf(db, shipId)!,
    motionInWorld(host, { ...fit.pose, vx: 0, vy: 0, omega: 0 }),
  );
  db.stationBerthClaim.insert({
    ...reserve(ctx, freshClaim(ctx, shipId, "", host.stationId, ""), fit),
    phase: "docked",
    // Its door was "opened for this visit": the clamps leave it shut.
    doorOpened: true,
    expiresMicros: 0n,
  });
  const [x, y] = stationToWorld(host, [fit.pose.x, fit.pose.y]);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, x, y }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Takes a parked Watch ship away again, with everything that belongs to it. */
export function removeWatchShip(
  ctx: Context,
  args: { operationId: string; shipId: string },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "remove-watch-ship",
    request = archiveJson(args),
    { shipId } = args;
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  if (
    !isWatchShip(ctx, shipId) ||
    db.gameShipAccess.shipId.find(shipId) ||
    [...db.character.by_ship.filter(shipId)].length ||
    [...db.constructionLocation.by_instance.filter(shipId)].length
  )
    throw new SenderError("Not an empty ship of the Common Watch");
  const own = new Set<unknown>([
    shipId,
    db.station.shipId.find(shipId)?.id,
    ...[...db.constructionDeck.by_instance.filter(shipId)].map(({ id }) => id),
    ...[...db.interactionObject.iter()]
      .filter((o) => o.shipId === shipId)
      .map(({ id }) => id),
  ]);
  own.delete(undefined);
  // Its small motion and running rows name no ship, so the search below would leave them.
  settleShip(db, shipId);
  dropCompactShown(db, shipId);
  settleShipMotion(db, shipId);
  const seq = { next: 0 },
    deleted: Record<string, number> = {};
  for (const table of ["stationBerthClaim", ...WIPED_SHIP_TABLES] as const) {
    const rows = db[table] as unknown as {
      iter(): Iterable<Row>;
      delete(row: Row): boolean;
    };
    const gone = [...rows.iter()].filter((r) =>
      KEYS.some((key) => own.has(r[key])),
    );
    for (const row of gone) {
      archiveRow(db, args.operationId, seq, table, "deleted", row);
      rows.delete(row);
    }
    if (gone.length) deleted[table] = gone.length;
  }
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ shipId, deleted }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
