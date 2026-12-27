/** One operator decision per ship. A private timer exists only while the ship is busy. */
import { fitFirstCrate, needsFirstCrate } from "./first-cargo";
import { prefabById } from "@sidereal/content/prefabs";
import { shipBuildId } from "./ship-feature-qualification";
import { ScheduleAt } from "spacetimedb";
import {
  SenderError,
  table,
  t,
  type Infer,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  catalogOf,
  currentComponentSnapshot,
  effectivePrefabPin,
  syncComponentSnapshots,
} from "./component-catalog";
import {
  CURRENT_SHIP_PINS,
  FED_SENTINEL_PIN,
  PREFAB_UPGRADE_SOURCES,
  REGISTERED_PREFAB_PINS,
} from "./prefab-ship-pins";
import {
  requireOperationId,
  requireShipOperator,
  validateShipOperatorConfig,
} from "./ship-operator";
import { planPrefabUpgrade, upgradePrefabShip } from "./ship-upgrade";
import { shipMotionOf } from "./ship-motion";
import { isShipLockedInTransit } from "./gate-hold";
import { berthClaimOf } from "./station-berths";
import { publishedDesignAboard } from "./developer-draft-vessel";
import { isOwnStation } from "./own-station";
import {
  addStationPump,
  needsStationPump,
  planStationPump,
  STATION_PUMP,
} from "./station-pump";

type Context = ReducerCtx<InferSchema<typeof world>>;
export const shipNewestWake = table(
  { name: "ship_newest_wake", public: false },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    shipId: t.string().unique(),
    operationId: t.string().unique(),
    principal: t.identity(),
    source: t.string(),
    revision: t.u64(),
    target: t.string(),
  },
);
type Wake = Infer<typeof shipNewestWake.rowType>;
type Request = Pick<
  Wake,
  "shipId" | "operationId" | "source" | "revision" | "target"
>;

function waiting({ db }: Context, id: string) {
  const berth = berthClaimOf(db, id);
  if (berth && berth.phase !== "docked") return "docking or departing";
  if (
    [
      ...db.shipDockingLink.by_ship_a.filter(id),
      ...db.shipDockingLink.by_ship_b.filter(id),
    ].length
  )
    return "linked to another ship";
  if ([...db.stationBeamJob.by_ship.filter(id)].length) return "cargo transfer";
  const station = db.station.shipId.find(id);
  if (
    station?.occupantId ||
    (station && db.constructionPilotSeat.stationId.find(station.id))
  )
    return "occupied helm";
  // A disconnected character's saved position is carried to qualified floor by settlePeople.
  if ([...db.character.by_ship.filter(id)].some((c) => c.connected))
    return "crew aboard";
  if (db.shipAutopilot.shipId.find(id)?.active || isShipLockedInTransit(db, id))
    return "in transit";
  const motion = shipMotionOf(db, id);
  if (
    motion &&
    (Math.hypot(motion.vx, motion.vy) > 0.05 || Math.abs(motion.omega) > 0.01)
  )
    return "moving";
  return "";
}

/** A station that a player owns grows from its core and has no plan to follow. Only what the core of
 * today brings and an older one lacks is added. Ships at its collar can stay. */
function stationWaiting({ db }: Context, id: string) {
  const { occupantId } = db.station.shipId.find(id) ?? {};
  if (db.shipBuildQueue.shipId.find(id)) return "being built";
  if (occupantId) return "occupied helm";
  if ([...db.constructionPassengerVisit.by_ship.filter(id)].length)
    return "a guest is aboard";
  if ([...db.character.by_ship.filter(id)].some((c) => c.connected))
    return "crew aboard";
  return "";
}

function inspect(ctx: Context, shipId: string) {
  const { db } = ctx,
    head = db.constructionInstanceHead.id.find(shipId);
  const prefab =
    head?.blueprintId.match(/^trusted-prefab:([^:]+):r\d+$/)?.[1] ?? "";
  const family = prefab.replace(/-fleet$/, "").replace(/-plan$/, "");
  const pin = [...CURRENT_SHIP_PINS, FED_SENTINEL_PIN].find(
    (p) => p.prefabId === prefab || p.prefabId === family + "-plan",
  );
  const target =
    pin && effectivePrefabPin(pin, catalogOf(currentComponentSnapshot(db)));
  const berth = berthClaimOf(db, shipId);
  const queued = db.shipNewestWake.shipId.find(shipId);
  const custom =
    !!head &&
    db.shipBuild.id.find(shipBuildId(shipId, head.revision))
      ?.blueprintSha256 === head.blueprintSha256;
  // What a developer published and gave to this ship stays until the game brings a newer plan.
  const currentCustom =
    (custom || !!(head && publishedDesignAboard(db, shipId))) &&
    head &&
    prefab === target?.prefabId &&
    head.blueprintId ===
      `trusted-prefab:${prefab}:r${prefabById(prefab)?.revision}`;
  const station = !!head && isOwnStation(db, shipId);
  const targetHash = station
    ? needsStationPump(db, shipId)
      ? STATION_PUMP
      : head.blueprintSha256
    : currentCustom
      ? head.blueprintSha256
      : target?.blueprintSha256;
  const row = {
    shipId,
    // Its owner builds on it, so what it becomes is in the receipt and not known before.
    custom: custom || station,
    name: db.ship.id.find(shipId)?.name,
    prefab,
    source: head?.blueprintSha256,
    revision: String(head?.revision ?? 0),
    targetPrefab: pin?.prefabId,
    target: targetHash,
    station: berth?.stationId,
    berth: berth?.berthId,
    kind: berth?.kind,
    phase: berth?.phase,
    pending:
      queued &&
      queued.source === head?.blueprintSha256 &&
      queued.target === targetHash &&
      queued.revision === head?.revision &&
      queued.principal.toHexString() === validateShipOperatorConfig(ctx)
        ? queued.operationId
        : undefined,
  };
  if (station) {
    if (targetHash !== STATION_PUMP)
      return { ...row, action: "current", reason: "" };
    const reason = stationWaiting(ctx, shipId);
    if (reason) return { ...row, action: "wait", then: "upgrade", reason };
    try {
      return planStationPump(ctx, shipId)
        ? { ...row, action: "upgrade", reason: "" }
        : {
            ...row,
            target: head.blueprintSha256,
            action: "current",
            reason: "no free place for a coolant pump, its owner has to add it",
          };
    } catch (error) {
      return { ...row, action: "refused", reason: String(error) };
    }
  }
  if (!head || !target)
    return { ...row, action: "refused", reason: "no trusted family plan" };
  if (head.blueprintSha256 === targetHash) {
    if (!needsFirstCrate(ctx, shipId))
      return { ...row, action: "current", reason: "" };
    const reason = waiting(ctx, shipId);
    return reason
      ? { ...row, action: "wait", then: "crate", reason }
      : { ...row, action: "crate", reason: "" };
  }
  const action =
    target.prefabId === prefab &&
    (custom ||
      [...PREFAB_UPGRADE_SOURCES, ...REGISTERED_PREFAB_PINS].some(
        (p) => p.blueprintSha256 === head.blueprintSha256,
      ))
      ? "upgrade"
      : "replace";
  const reason = waiting(ctx, shipId);
  if (reason) return { ...row, action: "wait", then: action, reason };
  try {
    const plan = planPrefabUpgrade(
      ctx,
      { ...upgradeArgs(row, "read-only"), dryRun: true },
      true,
    );
    if (plan.refusals.length)
      return { ...row, action: "refused", reason: plan.refusals.join("; ") };
    return { ...row, action, reason: "" };
  } catch (error) {
    return { ...row, action: "refused", reason: String(error) };
  }
}

function upgradeArgs(
  row: {
    shipId: string;
    revision: string;
    source?: string;
    targetPrefab?: string;
    target?: string;
  },
  operationId: string,
) {
  return {
    shipId: row.shipId,
    operationId,
    dryRun: false,
    expectedSourceBlueprintSha256: row.source!,
    expectedInstanceRevision: BigInt(row.revision),
    targetPrefabId: row.targetPrefab!,
    expectedTargetBlueprintSha256: row.target!,
  };
}

export function newestPlan(ctx: Context, shipId: string) {
  requireShipOperator(ctx);
  syncComponentSnapshots(ctx.db);
  return JSON.stringify(inspect(ctx, shipId));
}

/** A current ship needs no reinstall or pin change. Use the same wait and replay guards. */
function applyNewest(
  ctx: Context,
  row: ReturnType<typeof inspect>,
  operationId: string,
) {
  if (row.target === STATION_PUMP)
    return addStationPump(ctx, row.shipId, operationId);
  if (row.action !== "crate")
    return upgradePrefabShip(ctx, upgradeArgs(row, operationId), true);
  const { shipId } = row;
  const firstCrate = fitFirstCrate(ctx, shipId);
  if (firstCrate?.status === "placed") {
    const ship = ctx.db.ship.id.find(shipId)!;
    ctx.db.ship.id.update({ ...ship, revision: ship.revision + 1n });
  }
  ctx.db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind: "first-crate",
    request: JSON.stringify({
      shipId,
      source: row.source,
      revision: row.revision,
    }),
    summaryJson: JSON.stringify({ shipId, firstCrate }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

export function requestNewest(ctx: Context, args: Request) {
  requireShipOperator(ctx);
  requireOperationId(args.operationId);
  const { db } = ctx,
    row = inspect(ctx, args.shipId);
  if (
    row.source !== args.source ||
    row.target !== args.target ||
    row.revision !== String(args.revision)
  )
    throw new SenderError("Ship or plan changed, inspect again");
  if (row.action === "current") return;
  if (row.action === "refused") throw new SenderError(row.reason);
  if (
    db.shipOperatorOperation.operationId.find(args.operationId) ||
    db.shipNewestWake.operationId.find(args.operationId)
  )
    throw new SenderError("Operation already used");
  const pending = db.shipNewestWake.shipId.find(args.shipId);
  if (pending) {
    if (
      pending.source === args.source &&
      pending.target === args.target &&
      pending.revision === args.revision &&
      pending.principal.isEqual(ctx.sender)
    )
      return;
    db.shipNewestWake.scheduledId.delete(pending.scheduledId);
  }
  if (row.action === "wait") {
    db.shipNewestWake.insert({
      ...args,
      principal: ctx.sender,
      scheduledId: 0n,
      scheduledAt: ScheduleAt.interval(30_000_000n),
    });
    return;
  }
  applyNewest(ctx, row, args.operationId);
}

export function wakeNewest(ctx: Context, { wake }: { wake: Wake }) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw new SenderError("Server schedule only");
  const { db } = ctx,
    pending = db.shipNewestWake.scheduledId.find(wake.scheduledId);
  if (!pending) return;
  if (pending.target !== STATION_PUMP && waiting(ctx, pending.shipId)) return;
  const row = inspect(ctx, pending.shipId);
  if (row.action === "wait") return;
  db.shipNewestWake.scheduledId.delete(pending.scheduledId);
  if (
    // Its owner has built on meanwhile: the pump finds its place in the station as it is now.
    (pending.target !== STATION_PUMP &&
      (row.source !== pending.source ||
        row.revision !== String(pending.revision))) ||
    row.target !== pending.target ||
    validateShipOperatorConfig(ctx) !== pending.principal.toHexString() ||
    row.action === "refused" ||
    row.action === "current"
  ) {
    db.shipOperatorOperation.insert({
      operationId: pending.operationId,
      kind: "newest-stopped",
      principal: pending.principal,
      request: JSON.stringify({ shipId: pending.shipId }),
      summaryJson: JSON.stringify(row),
      createdMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
    return;
  }
  applyNewest(ctx, row, pending.operationId);
}
