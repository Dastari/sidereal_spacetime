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
      remaining: row.active ? [...row.inFlight, ...row.pending] : [],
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
    pending: [],
    inFlight: [],
    sinceMicros: now,
    retryMicros: 0n,
    skipped: 0,
    reason: "",
    status: "Queued",
  };
  const before = row.ids.length,
    seen = new Set(row.ids),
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
    row.pending.push(id);
    if (drone) row.drones.push(id);
  }
  if (!prior || row.ids.length > before) {
    row.retryMicros = 0n;
    run(ctx, row, inView);
  }
  if (old) table.shipId.update(row);
  else table.insert(row);
}

function stop(row: Queue, status: string) {
  row.active = false;
  row.status = status;
}

/** Reconcile every outstanding claim independently. Only the existing
 * per-item commands know capacity, arc, routing and cargo eligibility. */
function run(ctx: Context, row: Queue, inView?: Set<string>) {
  const { shipId } = row,
    now = ctx.timestamp.microsSinceUnixEpoch,
    drones = new Set(row.drones);
  const active: string[] = [];
  let beams = 0,
    deployed = 0,
    landing = 0;
  for (const id of row.inFlight) {
    const drone = drones.has(id);
    const claim = drone
      ? ctx.db.shipSalvageDrone.salvageId.find(id)
      : ctx.db.shipSalvageBeam.salvageId.find(id);
    if (claim?.shipId === shipId && claim.characterId === row.characterId) {
      active.push(id);
      if (drone) {
        deployed++;
        // The bay keeps this ID and slot across return trips.
        if (claim.startMicros > row.sinceMicros)
          row.sinceMicros = claim.startMicros;
      } else beams++;
      continue;
    }
    if (ctx.db.salvageIntake.salvageId.find("floor:" + id)?.shipId === shipId) {
      active.push(id);
      landing++;
      continue;
    }
    // A released claim frees capacity, not a receipt. Never retry this ID
    // even if a partial load or an interrupted pull left some in space.
    if ((inView ??= visible(ctx)).has(id)) row.reason = "Some left in space";
    row.sinceMicros = now;
    row.retryMicros = 0n;
  }
  row.inFlight = active;
  if (now - row.sinceMicros >= TIMEOUT) return stop(row, "Queue timed out");
  if (now < row.retryMicros) return;

  // Give a blocked direction a later turn. A different contact may fit an
  // open projector fan, or use the other method, on this very step.
  const count = Math.min(8, row.pending.length);
  let busy = "";
  for (let i = 0; i < count; i++) {
    const salvageId = row.pending.shift()!,
      drone = drones.has(salvageId);
    if (!(inView ??= visible(ctx)).has(salvageId)) {
      row.skipped++;
      row.reason = missing;
      continue;
    }
    if (held(ctx, salvageId)) {
      row.skipped++;
      row.reason = "Already claimed";
      continue;
    }
    try {
      (drone ? collectSalvageByDrone : collectSalvage)(ctx, {
        shipId,
        salvageId,
      });
      active.push(salvageId);
      if (drone) deployed++;
      else beams++;
      row.sinceMicros = now;
    } catch (error) {
      if (!(error instanceof SenderError)) throw error;
      const why = error.message;
      if (
        why === "All drones are busy" ||
        why === "The beam still has something"
      ) {
        busy = why;
        row.pending.push(salvageId);
        continue;
      }
      if (
        why === STALE_SHIP_POWER_ERROR ||
        why === LATE_COMMAND_ERROR ||
        why === DAMAGE_UPDATE_ERROR
      ) {
        busy = why;
        row.pending.unshift(salvageId);
        break;
      }
      if (/pilot|helm|permission|may not|computer|fuel/i.test(why))
        return stop(row, why);
      row.skipped++;
      row.reason = why;
    }
  }
  if (!active.length && !row.pending.length) return stop(row, "Queue ended");
  // A released claim clears this delay immediately. Otherwise avoid hot
  // loops over unavailable equipment, without starving a long tail.
  row.retryMicros = row.pending.length && busy ? now + RETRY : 0n;
  row.status =
    [
      beams && (beams === 1 ? "Tractor pulling" : beams + " pulling"),
      deployed && (deployed === 1 ? "1 drone" : deployed + " drones"),
      landing && landing + " landing",
    ]
      .filter(Boolean)
      .join(" · ") ||
    busy ||
    "Queued";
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
    if (!row.inFlight.length && now < row.retryMicros) continue;
    const asPilot = {
      ...ctx,
      sender: actor.owner,
      connectionId: ConnectionId.fromString(row.connectionId),
      databaseIdentity: ctx.databaseIdentity,
    };
    const dispatch = row.pending.length && now >= row.retryMicros,
      previous = row.inFlight,
      status = row.status,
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
      dispatch ||
      status !== row.status ||
      previous.length !== row.inFlight.length ||
      previous.some((id, i) => id !== row.inFlight[i]) ||
      since !== row.sinceMicros
    )
      table.shipId.update(row);
  }
}
