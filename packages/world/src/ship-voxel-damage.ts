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
import { activeCharacterFor, activeCharacterListFor } from "./active-character";
import { canAccessShipCargo } from "./cargo-containers";
import { crateInStationBeam } from "./cargo-in-beam";
import { requireAlive } from "./combat-damage";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import {
  consumeRepairBayPatchKits,
  countRepairBayPatchKits,
} from "./repair-bay";
import { noteHullRepair } from "./scrap";
import { severRoutesAtWorldCell } from "./ship-service-routes";
import {
  invalidateShipVoxelBreaches,
  trackHullBreach,
} from "./compartment-pressure";
import { touchShipAtmosphere } from "./airlock-field";
import { G } from "@sidereal/content/construction-grammar";
import { stableStringify } from "@sidereal/sim/layout-geometry";
import { worldToShip } from "@sidereal/sim/eva";
import {
  REPAIR_PATCH_KIT_ITEM_ID,
  repairPatchKitsForIntegrity,
} from "@sidereal/sim/repair-drones";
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
  type VoxelDamageCell,
  type VoxelImpact,
} from "@sidereal/sim/ship-voxel-damage";
import { shipMotionOf } from "./ship-motion";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const OP_ID_RE = /^[a-zA-Z0-9:_./-]{1,80}$/;
const MAX_REPAIR_RECEIPTS_PER_PRINCIPAL = 4096;
const DECK_PITCH_M = G.deck.pitchTexels / VOXEL_LATTICE_PER_METRE;
const ACTOR_TORSO_Z_M = 0.9;
const MAX_CONTAINER_NESTING = 6;
export const NO_PATCH_KIT_REFUSAL = "No patch kit in your bag or aboard";

type ContainerRow = NonNullable<
  ReturnType<Context["db"]["inventoryContainer"]["id"]["find"]>
>;
type ItemRow = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;

function isCarriedPersonalContainer(
  ctx: Pick<Context, "db">,
  container: ContainerRow,
): boolean {
  let current: ContainerRow | undefined = container;
  for (let depth = 0; depth < MAX_CONTAINER_NESTING && current; depth++) {
    if (!current.parentItemId) return Boolean(current.carried);
    const parentItem = ctx.db.inventoryItem?.id.find(current.parentItemId);
    if (!parentItem) return false;
    if (parentItem.equipmentSlot) return true;
    if (!parentItem.containerId) return false;
    current =
      ctx.db.inventoryContainer?.id.find(parentItem.containerId) ?? undefined;
  }
  return false;
}

function patchKitStacksInContainers(
  ctx: Pick<Context, "db">,
  containerIds: readonly string[],
): ItemRow[] {
  if (!ctx.db.inventoryItem || !containerIds.length) return [];
  const stacks: ItemRow[] = [];
  for (const containerId of containerIds) {
    const rows = ctx.db.inventoryItem.by_container
      ? [...ctx.db.inventoryItem.by_container.filter(containerId)]
      : [...ctx.db.inventoryItem.iter()].filter(
          (i) => i.containerId === containerId,
        );
    rows.sort((a, b) => a.id.localeCompare(b.id));
    for (const item of rows) {
      if (
        item.definitionId === REPAIR_PATCH_KIT_ITEM_ID &&
        !item.equipmentSlot &&
        (item.quantity ?? 1) > 0
      ) {
        stacks.push(item);
      }
    }
  }
  return stacks;
}

function consumeItemStack(ctx: Context, item: ItemRow, take: number) {
  const qty = item.quantity ?? 1;
  if (qty > take) {
    ctx.db.inventoryItem.id.update({ ...item, quantity: qty - take });
  } else {
    ctx.db.inventoryItem.id.delete(item.id);
    ctx.db.inventoryItemMembership?.itemId.delete(item.id);
    ctx.db.inventoryItemPin?.itemId.delete(item.id);
    ctx.db.itemRoll?.itemId.delete(item.id);
  }
}

/**
 * Atomically consume `kitsNeeded` patch kits in precedence order:
 * 1) Player's carried bag,
 * 2) Ship's repair bay stock,
 * 3) Cargo crates aboard the ship that the player may use.
 * Checks total availability BEFORE mutating any table so a refusal takes nothing.
 */
function consumePatchKitsForHandRepair(
  ctx: Context,
  actor: { id: string },
  shipId: string,
  ownsShip: boolean,
  kitsNeeded: number,
  now: bigint,
) {
  if (kitsNeeded <= 0) return;
  const carriedContainerIds: string[] = [];
  if (ctx.db.inventoryContainer) {
    const personal = ctx.db.inventoryContainer.by_character
      ? [...ctx.db.inventoryContainer.by_character.filter(actor.id)]
      : [...ctx.db.inventoryContainer.iter()].filter(
          (c) => c.characterId === actor.id,
        );
    personal.sort((a, b) => a.id.localeCompare(b.id));
    for (const c of personal) {
      if (c.kind === "grid" && isCarriedPersonalContainer(ctx, c)) {
        carriedContainerIds.push(c.id);
      }
    }
  }
  const bagStacks = patchKitStacksInContainers(ctx, carriedContainerIds);
  const bagHave = bagStacks.reduce((sum, i) => sum + (i.quantity ?? 1), 0);

  const canUseShipStock =
    ownsShip || canAccessShipCargo(ctx, shipId, actor, now);
  const bayHave = canUseShipStock ? countRepairBayPatchKits(ctx.db, shipId) : 0;

  const crateIds: string[] = [];
  if (canUseShipStock && ctx.db.shipCargoContainer?.by_ship) {
    const crates = [...ctx.db.shipCargoContainer.by_ship.filter(shipId)].sort(
      (a, b) => a.id.localeCompare(b.id),
    );
    for (const crate of crates) {
      if (ctx.db.stationCargo && crateInStationBeam(ctx.db, crate.id)) continue;
      const container = ctx.db.inventoryContainer?.id.find(crate.id);
      if (container && container.kind === "grid") crateIds.push(crate.id);
    }
  }
  const crateStacks = patchKitStacksInContainers(ctx, crateIds);
  const crateHave = crateStacks.reduce((sum, i) => sum + (i.quantity ?? 1), 0);

  if (bagHave + bayHave + crateHave < kitsNeeded) {
    throw new SenderError(NO_PATCH_KIT_REFUSAL);
  }

  let remaining = kitsNeeded;

  // 1. Player's carried bag.
  let tookFromBag = false;
  for (const item of bagStacks) {
    if (remaining <= 0) break;
    const take = Math.min(item.quantity ?? 1, remaining);
    consumeItemStack(ctx, item, take);
    remaining -= take;
    tookFromBag = true;
  }
  if (tookFromBag) {
    if (ctx.db.inventoryState) {
      const state = ctx.db.inventoryState.characterId.find(actor.id);
      if (state) {
        ctx.db.inventoryState.characterId.update({
          ...state,
          revision: state.revision + 1n,
        });
      }
    }
    if (ctx.db.constructionFlightBinding) {
      markCharacterFlightDirty(ctx, actor.id);
    }
  }

  // 2. Ship's repair bay stock.
  if (remaining > 0 && canUseShipStock) {
    remaining -= consumeRepairBayPatchKits(ctx, shipId, remaining);
  }

  // 3. Crates aboard the ship that the player may use.
  const touchedCrates = new Set<string>();
  for (const item of crateStacks) {
    if (remaining <= 0) break;
    const take = Math.min(item.quantity ?? 1, remaining);
    consumeItemStack(ctx, item, take);
    touchedCrates.add(item.containerId);
    remaining -= take;
  }
  if (touchedCrates.size > 0) {
    for (const crateId of touchedCrates) {
      const crateRow = ctx.db.shipCargoContainer?.id.find(crateId);
      if (crateRow) {
        ctx.db.shipCargoContainer.id.update({
          ...crateRow,
          revision: crateRow.revision + 1n,
          updatedMicros: now,
        });
      }
      const scope = ctx.db.inventoryContainerScope?.containerId.find(crateId);
      if (scope) {
        ctx.db.inventoryContainerScope.containerId.update({
          ...scope,
          revision: scope.revision + 1n,
        });
      }
    }
    if (ctx.db.constructionFlightBinding) {
      markShipFlightDirty(ctx, shipId);
    }
  }
}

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

/** Filtered public view: damaged voxel cells ONLY for ships the actor owns or currently occupies. */
export function ownShipVoxelDamage(ctx: ReadContext) {
  const shipIds = authorizedVoxelShipIds(ctx);
  const rows = [];
  for (const shipId of shipIds) {
    for (const r of ctx.db.shipVoxelDamage.by_ship.filter(shipId)) {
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

  let existingCount = [...ctx.db.shipVoxelDamage.by_ship.filter(shipId)].length;
  let affectedCount = 0;
  let breachedCount = 0;
  const now = ctx.timestamp.microsSinceUnixEpoch;

  for (const cell of cells) {
    const id = shipVoxelDamageId(shipId, cell);
    const row = ctx.db.shipVoxelDamage.id.find(id);
    const before = row?.integrity ?? 1;
    const nextIntegrity = applyVoxelDamageDelta(before, cell.delta);
    if (nextIntegrity >= before) continue;
    if (!row && existingCount >= VOXEL_MAX_DAMAGED_CELLS_PER_SHIP) continue;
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
      existingCount++;
    }
    affectedCount++;
    if (isVoxelBreached(nextIntegrity)) breachedCount++;
  }

  if (affectedCount > 0) {
    let deckId = `deck-${impact.deckIndex}`;
    if (ctx.db.constructionDeck?.by_instance) {
      for (const deck of ctx.db.constructionDeck.by_instance.filter(shipId)) {
        if (deck.sourceDeckId === deckId) {
          deckId = deck.id;
          break;
        }
      }
    }
    severRoutesAtWorldCell(
      ctx,
      shipId,
      deckId,
      impact.x,
      impact.y,
      impact.radiusM,
    );
  }
  if (breachedCount > 0) trackHullBreach(ctx, shipId);
  else if (affectedCount > 0) invalidateShipVoxelBreaches(shipId);

  return { shipId, affectedCount, breachedCount, cells };
}

function actorDeckIndexFromLocation(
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

  const ship = ctx.db.ship.id.find(args.shipId);
  const instance = ctx.db.constructionInstance?.id.find(args.shipId);
  if (!ship && !instance) throw new SenderError("Unknown ship");

  const ownsShip =
    (!!ship && ship.owner.isEqual(ctx.sender)) ||
    (!!instance && instance.owner.isEqual(ctx.sender));
  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  const location = ctx.db.constructionLocation?.characterId.find(actor.id);
  const visit = ctx.db.constructionPassengerVisit?.characterId.find(actor.id);
  const occupiesShip =
    !eva &&
    (actor.shipId === args.shipId ||
      location?.instanceId === args.shipId ||
      visit?.shipId === args.shipId);

  if (!ownsShip && !occupiesShip)
    throw new SenderError("Ship ownership or occupancy required to repair");

  // Compute actor's ship-local coordinates and verify physical reach (<= 4.0 m).
  let actorLocalX: number;
  let actorLocalY: number;
  let actorLocalZ: number | undefined;

  if (eva) {
    if (
      (eva.phase === "local" || eva.phase === "maglocked") &&
      eva.anchorShipId === args.shipId
    ) {
      actorLocalX = eva.localX;
      actorLocalY = eva.localY;
    } else {
      const motion = shipMotionOf(ctx.db, args.shipId);
      if (motion && eva.systemId && motion.systemId !== eva.systemId)
        throw new SenderError("Out of repair reach");
      const pose = motion ?? ship;
      if (!pose) throw new SenderError("Out of repair reach");
      const [lx, ly] = worldToShip(
        {
          x: pose.x,
          y: pose.y,
          vx: pose.vx,
          vy: pose.vy,
          heading: pose.heading,
          omega: pose.omega,
        },
        [eva.x, eva.y],
      );
      actorLocalX = lx;
      actorLocalY = ly;
    }
  } else {
    if (!occupiesShip)
      throw new SenderError("Stand aboard or EVA near the ship to repair");
    actorLocalX = actor.localX;
    actorLocalY = actor.localY;
    const actorDeck = actorDeckIndexFromLocation(ctx, location?.deckId);
    if (actorDeck !== undefined && actorDeck !== coord.deckIndex) {
      actorLocalZ = actorDeck * DECK_PITCH_M + ACTOR_TORSO_Z_M;
    }
  }

  const distM = voxelRepairDistanceM(
    actorLocalX,
    actorLocalY,
    coord,
    actorLocalZ,
  );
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
  if (
    [...ctx.db.shipVoxelRepairReceipt.by_principal.filter(ctx.sender)].length >=
    MAX_REPAIR_RECEIPTS_PER_PRINCIPAL
  )
    throw new SenderError(
      "Voxel repair operation ledger full; operator archival required",
    );

  const damageId = shipVoxelDamageId(args.shipId, coord);
  const row = ctx.db.shipVoxelDamage.id.find(damageId);
  if (!row) throw new SenderError("Voxel cell is already intact");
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
  );
  consumePatchKitsForHandRepair(
    ctx,
    actor,
    args.shipId,
    ownsShip,
    kitsNeeded,
    now,
  );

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
  noteHullRepair(ctx, args.shipId, coord, kitsNeeded);
  if (wasBreached) {
    invalidateShipVoxelBreaches(row.shipId);
    touchShipAtmosphere(ctx, row.shipId);
  }
  ctx.db.shipVoxelRepairReceipt.insert({
    operationId: receiptKey,
    principal: ctx.sender,
    request: canonicalRequest,
    shipId: args.shipId,
    cellKey,
    revision: nextRevision,
    createdMicros: now,
  });
}
