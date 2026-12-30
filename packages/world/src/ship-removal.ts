/** Removal and the operator's one-time repair of state left behind by older worlds (#2687). */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  archiveRow,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Context["db"];
type Row = Record<string, unknown>;

/** State of a ship kept in the archive for developer undo. */
export const SHIP_STATE_TABLES = [
  "constructionFlightConsumption",
  "interactionObjectPin",
  "juryRig",
  "shieldSector",
  "shipAmmoTest",
  "shipDisruption",
  "shipMountActivation",
  "shipMountSlot",
  "shipPropellant",
  "shipServiceFeedthrough",
  "shipServiceGraphState",
  "shipServiceRoute",
  "shipWeaponCycle",
] as const satisfies readonly (keyof Db)[];
/** The same, but of a moment, and some name a connection: gone without a copy. */
export const MOMENTARY = [
  "roomFire",
  "fireSpray",
  "engineVent",
  "placedGear",
  "skillPact",
  "derelictOrders",
  "gunOvercharge",
  "emergencyPower",
  "fieldWork",
  "pushedPart",
  "shieldFocus",
  "shieldImpact",
  "shieldImpactDue",
  "shipAfterburner",
  "shipAttackQueue",
  "shipDefense",
  "shipLastShot",
  "shipLoadedTubes",
  "shipMissileLock",
  "shipPickupQueue",
  // Only the helm's ownership tag. A launched missile and its impact finish independently.
  "shipOrdnanceOwner",
  "shipMountTrace",
  "shipTraceTold",
  "shipBarrelTold",
  "shipRailCharge",
  "shipFireGroupState",
  "stationRepairJob",
] as const satisfies readonly (keyof Db)[];

// Air caches and jump wakes are independent objects in space with their own lifetimes.
export const SHIP_STATE = [
  ...SHIP_STATE_TABLES,
  ...MOMENTARY,
  // Already in the full wipe. A pending wound also belongs in the orphan preview.
  "shipWoundDue",
] as const satisfies readonly (keyof Db)[];
type StateTable = (typeof SHIP_STATE)[number];

/** Station guns and shields use virtual ship ids. Gear can also be on a station deck. */
export function shipStateOnly(db: Db, row: Row) {
  const id = row.shipId;
  return (
    typeof id === "string" &&
    id !== "" &&
    !id.startsWith("station:") &&
    !db.stationPlanHost.stationId.find(id)
  );
}

/** Read each table by its owner, never by a target or a pilot. A pin belongs to the interaction object. */
function orphan(db: Db, table: StateTable, row: Row) {
  if (table === "interactionObjectPin")
    return !db.interactionObject.id.find(row.objectId as string);
  return shipStateOnly(db, row) && !db.ship.id.find(row.shipId as string);
}

/** The preview makes no writes. Applying archives each deleted row in the same transaction. */
export function sweepShipState(
  ctx: Context,
  args: { operationId: string; dryRun: boolean; expectedRows: number },
) {
  requireShipOperator(ctx);
  const { db } = ctx;
  const kind = "sweep-ship-state",
    request = JSON.stringify({ expectedRows: args.expectedRows });
  if (
    !args.dryRun &&
    priorOperation(db, ctx.sender, args.operationId, kind, request)
  )
    return db.shipOperatorOperation.operationId.find(args.operationId)!
      .summaryJson;
  const tables: Record<string, number> = {};
  let total = 0;
  const pending = new Map<StateTable, Row[]>();
  for (const name of SHIP_STATE) {
    const table = db[name] as unknown as {
      iter(): Iterable<Row>;
      delete(row: Row): boolean;
    };
    const gone: Row[] = [];
    tables[name] = 0;
    for (const row of table.iter()) {
      if (!orphan(db, name, row)) continue;
      tables[name]++;
      total++;
      if (!args.dryRun) gone.push(row);
    }
    if (gone.length) pending.set(name, gone);
  }
  const summaryJson = JSON.stringify({ tables, total });
  if (!args.dryRun) {
    if (total !== args.expectedRows)
      throw new SenderError("Ship state count changed. Preview again");
    const seq = { next: 0 };
    for (const [name, rows] of pending) {
      const table = db[name] as unknown as { delete(row: Row): boolean };
      for (const row of rows) {
        archiveRow(db, args.operationId, seq, name, "deleted", row);
        if (!table.delete(row))
          throw new SenderError("Ship state changed during removal");
      }
    }
    db.shipOperatorOperation.insert({
      operationId: args.operationId,
      principal: ctx.sender,
      kind,
      request,
      summaryJson,
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  return summaryJson;
}
