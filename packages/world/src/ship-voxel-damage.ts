import { mayAboard } from "./ship-crew-access";
import { REPAIRS } from "@sidereal/content/industry-core";
/**
 * Server authority for 1/16 m voxel ship structure damage & repair (issue #188).
 *
 * - Damage passes strictly through server authority (`applyShipVoxelDamage`) before clients
 *   receive filtered rows via `own_ship_voxel_damage` and rebuild affected chunks.
 * - Repair (`repairShipVoxel`) verifies authenticated connected living actor, ship access or
 *   occupancy, physical reach (<= 4.0 m to voxel centre in ship-local/world frame), CAS
 *   `expectedRevision`, and `operationId` idempotency, deleting the row when integrity hits 1.0.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { makeRoomForReceipt } from "./receipt-limits";
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { requireAlive } from "./combat-damage";
import { consumePatchKits } from "./patch-kits";
import { noteHullRepair } from "./scrap";
import { severRoutesAtWorldCell } from "./ship-service-routes";
import { wakeShipPower } from "./ship-rest";
import {
  invalidateShipVoxelBreaches,
  trackHullBreach,
} from "./compartment-pressure";
import { touchShipAtmosphere } from "./airlock-field";
import { G } from "@sidereal/content/construction-grammar";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { worldToShip } from "@sidereal/sim/eva";
import { repairPatchKitsForIntegrity } from "@sidereal/sim/repair-drones";
import {
  VOXEL_LATTICE_PER_METRE,
  VOXEL_MAX_DAMAGED_CELLS_PER_SHIP,
  VOXEL_REPAIR_REACH_M,
  applyVoxelDamageDelta,
  assertValidVoxelCoord,
  computeVoxelDamageCells,
  computeVoxelRepair,
  isVoxelBreached,
  shipVoxelDamageId,
  voxelCellKey,
  voxelRepairDistanceM,
  voxelToMetresCenter,
  type VoxelCoord,
  type VoxelDamageCell,
  type VoxelImpact,
} from "@sidereal/sim/ship-voxel-damage";
import { shipMotionOf } from "./ship-motion";
import { noteShipHit, noteShipWounds } from "./ship-wounds";
import { guestSight } from "./visitor-ship";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const OP_ID_RE = /^[a-zA-Z0-9:_./-]{1,80}$/;
const DECK_PITCH_M = G.deck.pitchTexels / VOXEL_LATTICE_PER_METRE;
const ACTOR_TORSO_Z_M = 0.9;

export const voxelDamageProjection = t.row("ShipVoxelDamageStatus", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  deckIndex: t.u8(),
  vx: t.i32(),
  vy: t.i32(),
  vz: t.i32(),
  integrity: t.f64(),
  revision: t.u64(),
});

/** Collect ship IDs the principal owns or currently occupies aboard. */
function authorizedVoxelShipIds(ctx: ReadContext): Set<string> {
  const shipIds = new Set<string>();
  for (const ship of ctx.db.ship.by_owner.filter(ctx.sender)) {
    shipIds.add(ship.id);
  }
  if (ctx.db.constructionInstance?.by_owner) {
    for (const inst of ctx.db.constructionInstance.by_owner.filter(
      ctx.sender,
    )) {
      shipIds.add(inst.id);
    }
  }
  for (const actor of activeCharacterListFor(ctx.db, ctx.sender)) {
    const inEva = !!ctx.db.evaBody?.characterId.find(actor.id);
    if (!inEva && actor.shipId) shipIds.add(actor.shipId);
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    if (!inEva && loc?.instanceId) shipIds.add(loc.instanceId);
    const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
    if (!inEva && visit?.shipId) shipIds.add(visit.shipId);
  }
  return shipIds;
}

/** Filtered public view: every damaged cell for the owner and the crew. A guest reads the cells on the
 * outside and in the rooms in sight, and nothing once they may not be aboard (#1786). Floor and roof
 * of a room count as that room. */
export function ownShipVoxelDamage(ctx: ReadContext) {
  const shipIds = authorizedVoxelShipIds(ctx);
  const rows = [];
  for (const shipId of shipIds) {
    let hidden: ReturnType<typeof hiddenFromGuest> | null = null;
    for (const r of ctx.db.shipVoxelDamage.by_ship.filter(shipId)) {
      if (hidden === null) hidden = hiddenFromGuest(ctx, shipId);
      if (hidden?.(r)) continue;
      rows.push({
        id: r.id,
        shipId: r.shipId,
        deckIndex: r.deckIndex,
        vx: r.vx,
        vy: r.vy,
        vz: r.vz,
        integrity: r.integrity,
        revision: r.revision,
      });
    }
  }
  return rows;
}

/** Undefined for the owner and the crew. */
export function hiddenFromGuest(ctx: ReadContext, shipId: string) {
  const guest = guestSight(ctx, shipId);
  if (!guest) return undefined;
  const decks = new Map(
      [...(ctx.db.constructionDeck?.by_instance.filter(shipId) ?? [])].map(
        (deck) => [deck.sourceDeckId, deck],
      ),
    ),
    // The cells of a hole lie above each other.
    known = new Map<string, boolean>();
  return ({ deckIndex, vx, vy, vz }: VoxelCoord) => {
    const column = `${deckIndex}:${vx}:${vy}`;
    let hidden = known.get(column);
    if (hidden === undefined) {
      const [x, y] = voxelToMetresCenter({ vx, vy, vz });
      hidden =
        guest.room(x, y, decks.get(`deck-${deckIndex}`) ?? null) === false;
      known.set(column, hidden);
    }
    return hidden;
  };
}

export interface AppliedVoxelDamage {
  shipId: string;
  affectedCount: number;
  breachedCount: number;
  cells: VoxelDamageCell[];
}

/**
 * Internal server-authority helper: validates finite impact coordinates, caps affected cells
 * per hit and per ship, persists/updates damaged voxel rows, and increments cell revisions.
 */
export function applyShipVoxelDamage(
  ctx: Context,
  shipId: string,
  impact: VoxelImpact,
): AppliedVoxelDamage {
  if (typeof shipId !== "string" || !shipId.trim())
    throw new SenderError("Ship ID is required");
  const shipExists =
    !!ctx.db.ship.id.find(shipId) ||
    !!ctx.db.constructionInstance?.id.find(shipId);
  if (!shipExists) throw new SenderError("Unknown ship");

  let cells: VoxelDamageCell[];
  try {
    cells = computeVoxelDamageCells(impact);
  } catch (error) {
    throw new SenderError(String(error));
  }

  return writeHullDamage(
    ctx,
    shipId,
    cells,
    [...ctx.db.shipVoxelDamage.by_ship.filter(shipId)].length,
    [{ ...impact }],
  );
}

/**
 * Store the loss of `cells` and everything that follows from it. `damagedRows` is how many damaged
 * cells the ship had, so that a hit reads the ship's rows only once. `cuts` are the places where
 * pipes and cables under the floor may be cut.
 */
export function writeHullDamage(
  ctx: Context,
  shipId: string,
  cells: VoxelDamageCell[],
  damagedRows: number,
  cuts: readonly {
    deckIndex: number;
    x: number;
    y: number;
    radiusM: number;
  }[],
): AppliedVoxelDamage {
  let affectedCount = 0;
  let breachedCount = 0;
  const now = ctx.timestamp.microsSinceUnixEpoch;

  for (const cell of cells) {
    const id = shipVoxelDamageId(shipId, cell);
    const row = ctx.db.shipVoxelDamage.id.find(id);
    const before = row?.integrity ?? 1;
    const nextIntegrity = applyVoxelDamageDelta(before, cell.delta);
    if (nextIntegrity >= before) continue;
    if (!row && damagedRows >= VOXEL_MAX_DAMAGED_CELLS_PER_SHIP) continue;
    const nextRow = {
      id,
      shipId,
      deckIndex: cell.deckIndex,
      vx: cell.vx,
      vy: cell.vy,
      vz: cell.vz,
      integrity: nextIntegrity,
      revision: (row?.revision ?? 0n) + 1n,
      updatedMicros: now,
    };
    if (row) ctx.db.shipVoxelDamage.id.update(nextRow);
    else {
      ctx.db.shipVoxelDamage.insert(nextRow);
      damagedRows++;
    }
    affectedCount++;
    if (isVoxelBreached(nextIntegrity)) breachedCount++;
  }

  if (affectedCount > 0) {
    wakeShipPower(ctx.db, shipId);
    for (const cut of cuts) {
      let deckId = `deck-${cut.deckIndex}`;
      if (ctx.db.constructionDeck?.by_instance) {
        for (const deck of ctx.db.constructionDeck.by_instance.filter(shipId)) {
          if (deck.sourceDeckId === deckId) {
            deckId = deck.id;
            break;
          }
        }
      }
      severRoutesAtWorldCell(ctx, shipId, deckId, cut.x, cut.y, cut.radiusM);
    }
  }
  if (breachedCount > 0) {
    trackHullBreach(ctx, shipId);
    noteShipHit(ctx, shipId);
  } else if (affectedCount > 0) invalidateShipVoxelBreaches(shipId);

  return { shipId, affectedCount, breachedCount, cells };
}

export function actorDeckIndexFromLocation(
  ctx: Context,
  deckId: string | undefined,
): number | undefined {
  if (!deckId) return undefined;
  const deck = ctx.db.constructionDeck?.id.find(deckId);
  const sourceId = deck?.sourceDeckId ?? deckId;
  const match = /^deck-(\d+)$/.exec(sourceId);
  return match ? Number(match[1]) : undefined;
}

/**
 * Where a person stands who repairs something of a ship: aboard it, or outside in a suit. In the
 * frame of the ship. Refuses whoever has no business there.
 */
export function repairStand(
  ctx: Context,
  actor: { id: string; shipId: string; localX: number; localY: number },
  shipId: string,
): { x: number; y: number; deckIndex?: number; ownsShip: boolean } {
  const ship = ctx.db.ship.id.find(shipId);
  const instance = ctx.db.constructionInstance?.id.find(shipId);
  if (!ship && !instance) throw new SenderError("Unknown ship");
  const owner = ctx.db.character?.id?.find(actor.id)?.owner ?? ctx.sender;
  const ownsShip =
    (!!ship && ship.owner.isEqual(owner)) ||
    (!!instance && instance.owner.isEqual(owner));
  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  const location = ctx.db.constructionLocation?.characterId.find(actor.id);
  const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
  const occupiesShip =
    !eva &&
    (actor.shipId === shipId ||
      location?.instanceId === shipId ||
      visit?.shipId === shipId);
  if (!ownsShip && !occupiesShip)
    throw new SenderError("Ship ownership or occupancy required to repair");
  if (
    !ownsShip &&
    !mayAboard(
      { db: ctx.db, sender: owner },
      actor.id,
      shipId,
      "repair",
      ctx.timestamp.microsSinceUnixEpoch,
    )
  )
    throw new SenderError("Machine and repair access required");
  if (!eva) {
    if (!occupiesShip)
      throw new SenderError("Stand aboard or EVA near the ship to repair");
    return {
      x: actor.localX,
      y: actor.localY,
      deckIndex: actorDeckIndexFromLocation(ctx, location?.deckId),
      ownsShip,
    };
  }
  if (
    (eva.phase === "local" || eva.phase === "maglocked") &&
    eva.anchorShipId === shipId
  )
    return { x: eva.localX, y: eva.localY, ownsShip };
  const motion = shipMotionOf(ctx.db, shipId);
  if (motion && eva.systemId && motion.systemId !== eva.systemId)
    throw new SenderError("Out of repair reach");
  const pose = motion ?? ship;
  if (!pose) throw new SenderError("Out of repair reach");
  const { x, y, vx, vy, heading, omega } = pose;
  const [localX, localY] = worldToShip({ x, y, vx, vy, heading, omega }, [
    eva.x,
    eva.y,
  ]);
  return { x: localX, y: localY, ownsShip };
}

/**
 * Authoritative voxel repair reducer.
 * Validates living connected actor, ship ownership/occupancy, physical reach (<= 4.0 m),
 * `operationId` idempotency, and CAS `expectedRevision`; deletes the damage row when
 * integrity reaches `1.0`.
 */
export function repairShipVoxel(
  ctx: Context,
  args: {
    shipId: string;
    deckIndex: number;
    vx: number;
    vy: number;
    vz: number;
    amount: number;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  if (!OP_ID_RE.test(args.operationId))
    throw new SenderError("Invalid repair operation ID");
  let coord;
  try {
    coord = assertValidVoxelCoord({
      deckIndex: args.deckIndex,
      vx: args.vx,
      vy: args.vy,
      vz: args.vz,
    });
  } catch (error) {
    throw new SenderError(String(error));
  }
  if (
    typeof args.amount !== "number" ||
    !Number.isFinite(args.amount) ||
    args.amount <= 0 ||
    args.amount > 1
  )
    throw new SenderError("Repair amount must be finite and in (0, 1]");
  if (args.expectedRevision < 0n)
    throw new SenderError("Invalid expected revision");

  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Connected character required");
  requireAlive(ctx);

  const stand = repairStand(ctx, actor, args.shipId),
    { ownsShip } = stand;
  // On another deck the way through the floor counts too.
  const actorLocalZ =
    stand.deckIndex !== undefined && stand.deckIndex !== coord.deckIndex
      ? stand.deckIndex * DECK_PITCH_M + ACTOR_TORSO_Z_M
      : undefined;

  const distM = voxelRepairDistanceM(stand.x, stand.y, coord, actorLocalZ);
  if (distM > VOXEL_REPAIR_REACH_M + 1e-6)
    throw new SenderError(
      `Move within ${VOXEL_REPAIR_REACH_M.toFixed(1)} m of the damaged hull voxel`,
    );

  // Idempotency receipt check precedes missing-row / CAS checks so replaying a full repair
  // that deleted the damaged row remains an idempotent no-op.
  const cellKey = voxelCellKey(coord);
  const receiptKey = `${ctx.sender.toHexString()}:${args.operationId}`;
  const canonicalRequest = stableStringify({
    shipId: args.shipId,
    deckIndex: coord.deckIndex,
    vx: coord.vx,
    vy: coord.vy,
    vz: coord.vz,
    amount: Math.round(args.amount * 1e6) / 1e6 + 0,
    expectedRevision: args.expectedRevision.toString(),
  });
  const priorReceipt =
    ctx.db.shipVoxelRepairReceipt.operationId.find(receiptKey);
  if (priorReceipt) {
    if (priorReceipt.request !== canonicalRequest)
      throw new SenderError("Operation ID reused with different request");
    return;
  }

  const damageId = shipVoxelDamageId(args.shipId, coord);
  const row = ctx.db.shipVoxelDamage.id.find(damageId);
  if (!row || (!ownsShip && hiddenFromGuest(ctx, args.shipId)?.(row)))
    throw new SenderError("Voxel cell is already intact");
  if (args.expectedRevision !== row.revision)
    throw new SenderError("Voxel damage revision conflict");

  let repair;
  try {
    repair = computeVoxelRepair(row.integrity, args.amount);
  } catch (error) {
    throw new SenderError(String(error));
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const kitsNeeded = repairPatchKitsForIntegrity(
    repair.nextIntegrity - row.integrity,
    REPAIRS.cell,
  );
  consumePatchKits(ctx, {
    actor,
    count: kitsNeeded,
    reason: "hull-repair",
    causationId: `hull-repair:${args.shipId}:${cellKey}@${now}`,
    shipId: args.shipId,
    allowShipStock: ownsShip,
  });

  const nextRevision = row.revision + 1n;
  const wasBreached = isVoxelBreached(row.integrity);
  if (repair.restoredIntact) {
    ctx.db.shipVoxelDamage.id.delete(row.id);
  } else {
    ctx.db.shipVoxelDamage.id.update({
      ...row,
      integrity: repair.nextIntegrity,
      revision: nextRevision,
      updatedMicros: now,
    });
  }
  wakeShipPower(ctx.db, row.shipId);
  noteHullRepair(ctx, args.shipId, coord, kitsNeeded);
  if (wasBreached) {
    invalidateShipVoxelBreaches(row.shipId);
    touchShipAtmosphere(ctx, row.shipId);
    noteShipWounds(ctx, row.shipId);
  }
  const receipts = ctx.db.shipVoxelRepairReceipt;
  makeRoomForReceipt(receipts.by_principal.filter(ctx.sender), (r) =>
    receipts.operationId.delete(r.operationId),
  );
  receipts.insert({
    operationId: receiptKey,
    principal: ctx.sender,
    request: canonicalRequest,
    shipId: args.shipId,
    cellKey,
    revision: nextRevision,
    createdMicros: now,
  });
}
