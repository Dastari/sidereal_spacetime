import { ConnectionId, type Infer } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { shipPickupQueue } from "./ship-pickup-queue-tables";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import { consumeInputControl } from "./input-control";
import { mayAboard } from "./ship-crew-access";
import { prefabPowerStatus } from "./ship-power";
import { isShipLockedInTransit } from "./transit-gate";
import { canAccessShipCargo } from "./cargo-containers";
import { shipMotionOf } from "./ship-motion";
import { visibleSalvageContainers } from "./salvage";
import { collectSalvage } from "./ship-salvage-beam";
import { collectSalvageByDrone } from "./ship-salvage-drone";
import {
  pilotHoldsHelm,
  STALE_SHIP_POWER_ERROR,
  DAMAGE_UPDATE_ERROR,
  LATE_COMMAND_ERROR,
} from "./pilot-intent-guard";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Read = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Queue = Infer<typeof shipPickupQueue.rowType>;
const LIMIT = 512; // bounded by the sensor scan
const TIMEOUT = 120_000_000n;
const RETRY = 250_000n;
const missing = "No longer visible";
const held = (ctx: Context, id: string) =>
  ctx.db.shipSalvageBeam.salvageId.find(id) ??
  ctx.db.shipSalvageDrone.salvageId.find(id);
const visible = (ctx: Context) =>
  new Set(
    visibleSalvageContainers(ctx)
      .filter((p) => !p.shipId)
      .map((p) => p.id),
  );

function current(ctx: Read, shipId: string) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected || actor.shipId !== shipId || isDead(ctx, actor.id))
    return;
  const seat = ctx.db.constructionPilotSeat.characterId.find(actor.id);
  const station = ctx.db.station.shipId.find(shipId);
  if (
    !seat ||
    seat.shipId !== shipId ||
    seat.recoveryRequested ||
    !station?.operational ||
    station.occupantId !== actor.id ||
    !canAccessShipCargo(ctx, shipId, actor)
  )
    return;
  return seat;
}

export function ownShipPickupQueue(ctx: Read) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.shipId) return [];
  const row = ctx.db.shipPickupQueue.shipId.find(actor.shipId);
  if (
    !row ||
    row.characterId !== actor.id ||
    current(ctx, actor.shipId)?.revision !== row.seatRevision
  )
    return [];
  const { shipId, ids, skipped, reason, status } = row;
  return [
    {
      shipId,
      remaining: row.active ? ids.slice(row.index) : [],
      total: ids.length,
      skipped,
      reason,
      status,
    },
  ];
}

function authorize(ctx: Context, shipId: string) {
  const seat = current(ctx, shipId),
    connectionId = ctx.connectionId?.toHexString();
  if (
    !seat ||
    !connectionId ||
    ctx.db.inputControl.characterId.find(seat.characterId)?.connectionId !==
      connectionId ||
    !consumeInputControl(ctx, seat.characterId) ||
    !canAccessShipCargo(
      ctx,
      shipId,
      { id: seat.characterId },
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    throw new SenderError("Current pilot and hold access required");
  return { seat, connectionId };
}

export function cancelShipPickups(
  ctx: Context,
  { shipId }: { shipId: string },
) {
  const { seat } = authorize(ctx, shipId);
  const table = ctx.db.shipPickupQueue.shipId,
    row = table.find(shipId);
  if (row?.characterId === seat.characterId) table.delete(shipId);
}

/** One command, one explicit set of IDs. No rock sibling search, no client
 * choice of projector, drone slot, recipient or completion. */
export function enqueueShipPickups(
  ctx: Context,
  {
    shipId,
    salvageIds,
    drone,
  }: { shipId: string; salvageIds: string[]; drone: boolean },
) {
  const { seat, connectionId } = authorize(ctx, shipId);
  if (!pilotHoldsHelm(ctx, seat.characterId, shipId))
    throw new SenderError("Current pilot control required");
  if (
    !salvageIds.length ||
    salvageIds.length > LIMIT ||
    salvageIds.some((id) => !id || id.length > 512)
  )
    throw new SenderError("Select up to 512 pickups");
  const pose = shipMotionOf(ctx.db, shipId);
  if (!pose) throw new SenderError("Active pilot required");
  const table = ctx.db.shipPickupQueue,
    old = table.shipId.find(shipId),
    now = ctx.timestamp.microsSinceUnixEpoch;
  const prior =
    old?.active &&
    old.seatRevision === seat.revision &&
    old.characterId === seat.characterId &&
    old.connectionId === connectionId &&
    old.systemId === pose.systemId
      ? old
      : undefined;
  const row: Queue = prior ?? {
    shipId,
    characterId: seat.characterId,
    connectionId,
    seatRevision: seat.revision,
    systemId: pose.systemId,
    active: true,
    ids: [],
    drones: [],
    index: 0,
    started: false,
    sinceMicros: now,
    retryMicros: 0n,
    skipped: 0,
    reason: "",
    status: "Queued",
  };
  const seen = new Set(row.ids),
    inView = visible(ctx);
  for (const id of salvageIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (!inView.has(id)) {
      row.skipped++;
      row.reason = missing;
      continue;
    }
    if (row.ids.length >= LIMIT) throw new SenderError("Pickup queue full");
    row.ids.push(id);
    if (drone) row.drones.push(id);
  }
  if (!prior) run(ctx, row, inView);
  if (old) table.shipId.update(row);
  else table.insert(row);
}

function stop(row: Queue, status: string) {
  row.active = false;
  row.status = status;
}
function next(row: Queue, now: bigint, why?: string) {
  if (why) {
    row.skipped++;
    row.reason = why;
  }
  row.index++;
  row.started = false;
  row.sinceMicros = now;
  row.retryMicros = 0n;
  row.status = "Queued";
}

/** Dispatch through the ordinary per-pile guards. Only an explicit rejection
 * for occupied equipment or a pending power solve permits a retry. */
function run(ctx: Context, row: Queue, inView?: Set<string>) {
  const { shipId } = row,
    now = ctx.timestamp.microsSinceUnixEpoch;
  const claim = row.started ? held(ctx, row.ids[row.index]!) : undefined;
  if (
    claim?.shipId === shipId &&
    claim.characterId === row.characterId &&
    claim.startMicros > row.sinceMicros
  ) {
    row.sinceMicros = claim.startMicros;
    row.status = "Drone returning for more";
  }
  if (now - row.sinceMicros >= TIMEOUT) return stop(row, "Queue timed out");
  if (row.started) {
    const id = row.ids[row.index]!;
    if (
      claim?.shipId === shipId ||
      ctx.db.salvageIntake.salvageId.find("floor:" + id)?.shipId === shipId
    )
      return;
    // Ending a claim confirms only that the equipment is free. Delivery and
    // partial transfer receipts are issued separately by the intake path.
    if ((inView ??= visible(ctx)).has(id)) row.reason = "Some left in space";
    next(row, now);
  }
  // Skip a bounded number of stale contacts per step; never discard the tail.
  for (let i = 0; i < 8 && row.index < row.ids.length; i++) {
    const salvageId = row.ids[row.index]!,
      drone = row.drones.includes(salvageId);
    if (!(inView ??= visible(ctx)).has(salvageId)) {
      next(row, now, missing);
      continue;
    }
    if (held(ctx, salvageId)) {
      next(row, now, "Already claimed");
      continue;
    }
    try {
      (drone ? collectSalvageByDrone : collectSalvage)(ctx, {
        shipId,
        salvageId,
      });
      row.started = true;
      row.sinceMicros = now;
      row.retryMicros = 0n;
      row.status = drone ? "Drone deployed" : "Tractor pulling";
      return;
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      const why = error.message;
      if (
        why === "All drones are busy" ||
        why === "The beam still has something" ||
        why === STALE_SHIP_POWER_ERROR ||
        why === LATE_COMMAND_ERROR ||
        why === DAMAGE_UPDATE_ERROR
      ) {
        row.retryMicros = now + RETRY;
        row.status = why;
        return;
      }
      if (/pilot|helm|permission|may not|computer|fuel/i.test(why))
        return stop(row, why);
      next(row, now, why);
    }
  }
  if (row.index === row.ids.length) stop(row, "Queue ended");
}

export function stepShipPickups(ctx: Context) {
  const table = ctx.db.shipPickupQueue;
  if (!table) return;
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...table.by_active.filter(true)]) {
    const actor = ctx.db.character.id.find(row.characterId);
    if (
      !actor?.connected ||
      !consumeInputControl(ctx, row.characterId) ||
      ctx.db.inputControl.characterId.find(row.characterId)?.connectionId !==
        row.connectionId ||
      ctx.db.constructionPilotSeat.characterId.find(row.characterId)
        ?.revision !== row.seatRevision ||
      shipMotionOf(ctx.db, row.shipId)?.systemId !== row.systemId ||
      isShipLockedInTransit(ctx.db, row.shipId) ||
      prefabPowerStatus(ctx, row.shipId) === "unpowered" ||
      !mayAboard(
        { db: ctx.db, sender: actor.owner },
        actor.id,
        row.shipId,
        "fly",
        now,
      ) ||
      !canAccessShipCargo(
        { db: ctx.db, sender: actor.owner },
        row.shipId,
        actor,
        now,
      )
    ) {
      table.shipId.delete(row.shipId);
      continue;
    }
    // A transfer dirties the flight definition. The scheduled solver may not
    // have rebuilt it yet. Recheck the grant and seat every step, then let
    // pilot() in the existing collection command resolve the current flight
    // and computer immediately before dispatch, just like a single order.
    if (now < row.retryMicros) continue;
    const asPilot = {
      ...ctx,
      sender: actor.owner,
      connectionId: ConnectionId.fromString(row.connectionId),
      databaseIdentity: ctx.databaseIdentity,
    };
    const previous = row.index,
      started = row.started,
      since = row.sinceMicros;
    try {
      if (current(asPilot, row.shipId)?.revision !== row.seatRevision) {
        table.shipId.delete(row.shipId);
        continue;
      }
      run(asPilot, row);
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      stop(row, error.message);
    }
    if (
      !row.active ||
      row.index !== previous ||
      row.started !== started ||
      since !== row.sinceMicros ||
      row.retryMicros > now
    )
      table.shipId.update(row);
  }
}
