/**
 * Shared patch-kit consumption for hand repairs (machines #700, hand hull repair #534/#1094).
 *
 * Priority order:
 *   1. Actor's carried bag / pockets
 *   2. Ship repair bay stock (`ship_repair_bay` `stock["patch-kit"]`) when the actor may use ship stock
 *   3. Accessible crates on the ship or station deck (cargo crates, lockers, factory line crates)
 *
 * Validates total availability before mutating anything; every consumed item or stock decrement
 * goes through the existing inventory / lifecycle helpers with an audit record.
 */
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { trimLoads, type PartLoads } from "@sidereal/sim/batch-credit";
import { readStationDeckId } from "@sidereal/sim/station-structure";
import type world from "./index";
import { isTestCopy } from "./armoury";
import { canAccessShipCargo } from "./cargo-containers";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { goodsNotOnGrid, gridStorageOf } from "./grid-storage";
import { recordLifecycleEvent } from "./lifecycle";
import { spendItemUnit } from "./medkit-use";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

type Context = ReducerCtx<InferSchema<typeof world>>;
type CharacterRow = NonNullable<
  ReturnType<Context["db"]["character"]["id"]["find"]>
>;
type ItemRow = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;
type RepairBayRow = NonNullable<
  ReturnType<Context["db"]["shipRepairBay"]["deviceId"]["find"]>
>;

export const PATCH_KIT_DEFINITION_ID = "patch-kit";

export interface ConsumePatchKitsArgs {
  actor: Pick<CharacterRow, "id" | "owner" | "shipId">;
  count: number;
  material?: "glass";
  reason: string;
  causationId: string;
  /** Ship context for repair bay stock & ship crates (defaults to actor.shipId when not on a station deck). */
  shipId?: string;
  /** Current deck ID (station deck ID when repairing on a station). */
  deckId?: string;
  /** Caller already verified ship ownership (allows EVA hull repair to draw from own ship stock/crates). */
  allowShipStock?: boolean;
  /** Only find out whether there are enough; nothing is taken. */
  checkOnly?: boolean;
  /** Optional hook called after mutating a factory line crate so the caller can settle the line. */
  onLineCrate?: (lineId: string, containerId: string, taken: number) => void;
}

export interface ConsumePatchKitsResult {
  consumed: number;
  fromBag: number;
  fromStock: number;
  fromCrates: number;
}

function isCarriedContainer(
  ctx: Context,
  actorId: string,
  containerId: string,
) {
  let currentId = containerId;
  for (let depth = 0; depth < 7; depth++) {
    const container = ctx.db.inventoryContainer?.id.find(currentId);
    if (!container || container.characterId !== actorId) return false;
    if (!container.parentItemId) return Boolean(container.carried);
    const parent = ctx.db.inventoryItem?.id.find(container.parentItemId);
    if (!parent || parent.characterId !== actorId) return false;
    if (parent.equipmentSlot) return true;
    currentId = parent.containerId;
  }
  return false;
}

function isCarriedByActor(ctx: Context, actorId: string, item: ItemRow) {
  if (item.characterId !== actorId || item.equipmentSlot) return false;
  return isCarriedContainer(ctx, actorId, item.containerId);
}

function carriedPatchKits(
  ctx: Context,
  actorId: string,
  material: string,
): ItemRow[] {
  if (!ctx.db.inventoryItem) return [];
  if (ctx.db.inventoryItem.by_character) {
    return [...ctx.db.inventoryItem.by_character.filter(actorId)]
      .filter(
        (item) =>
          item.definitionId === material &&
          isCarriedByActor(ctx, actorId, item) &&
          !isTestCopy(ctx, item.id),
      )
      .sort(
        (a, b) =>
          (a.quantity ?? 1) - (b.quantity ?? 1) || a.id.localeCompare(b.id),
      );
  }
  if (
    !ctx.db.inventoryContainer?.by_character ||
    !ctx.db.inventoryItem.by_container
  )
    return [];
  const kits: ItemRow[] = [];
  for (const container of ctx.db.inventoryContainer.by_character.filter(
    actorId,
  )) {
    if (
      container.kind !== "grid" ||
      !isCarriedContainer(ctx, actorId, container.id)
    )
      continue;
    for (const item of ctx.db.inventoryItem.by_container.filter(container.id)) {
      if (
        item.definitionId === material &&
        item.characterId === actorId &&
        !item.equipmentSlot &&
        !isTestCopy(ctx, item.id)
      ) {
        kits.push(item);
      }
    }
  }
  return kits.sort(
    (a, b) => (a.quantity ?? 1) - (b.quantity ?? 1) || a.id.localeCompare(b.id),
  );
}

/** Items in a crate using indexed lookups only (never scans the full `inventory_item` table). */
function itemsInContainer(ctx: Context, containerId: string): ItemRow[] {
  if (ctx.db.inventoryItem?.by_container) {
    return [...ctx.db.inventoryItem.by_container.filter(containerId)].filter(
      (item) => !item.characterId,
    );
  }
  if (ctx.db.inventoryItemMembership?.by_container) {
    return [...ctx.db.inventoryItemMembership.by_container.filter(containerId)]
      .map(({ itemId }) => ctx.db.inventoryItem.id.find(itemId))
      .filter((i): i is ItemRow => !!i && !i.characterId);
  }
  return [];
}

interface CrateSource {
  containerId: string;
  lineId: string;
  items: ItemRow[];
}

function canUseShipResources(
  ctx: Context,
  args: ConsumePatchKitsArgs,
  shipId: string,
  now: bigint,
) {
  return (
    Boolean(args.allowShipStock) ||
    canAccessShipCargo(ctx, shipId, args.actor, now)
  );
}

function accessibleCrates(
  ctx: Context,
  args: ConsumePatchKitsArgs,
  now: bigint,
): CrateSource[] {
  const candidates = new Map<string, string>();
  const stationDeck = args.deckId ? readStationDeckId(args.deckId) : undefined;

  if (stationDeck) {
    const isStaff = stationStaff(ctx.db, ctx.sender);
    const allowed = (containerId: string) => {
      const policy =
        ctx.db.stationContainerPolicy?.containerId.find(containerId);
      if (!policy) return false;
      return (
        policy.transferPolicy === "free" ||
        (policy.transferPolicy === "staff_only" && isStaff)
      );
    };
    if (ctx.db.factoryLine && ctx.db.factoryStore) {
      for (const line of ctx.db.factoryLine.by_instance.filter(
        stationDeck.stationId,
      )) {
        if (line.deckId !== args.deckId) continue;
        for (const store of ctx.db.factoryStore.by_line.filter(line.id)) {
          if (allowed(store.containerId))
            candidates.set(store.containerId, line.id);
        }
      }
    }
    if (ctx.db.stationContainerPolicy) {
      for (const policy of ctx.db.stationContainerPolicy.iter()) {
        if (
          policy.stationId === stationDeck.stationId &&
          !candidates.has(policy.containerId) &&
          allowed(policy.containerId)
        ) {
          const scope = ctx.db.inventoryContainerScope?.containerId.find(
            policy.containerId,
          );
          if (!scope || scope.deckId === args.deckId)
            candidates.set(policy.containerId, "");
        }
      }
    }
  } else {
    const shipId = args.shipId ?? args.actor.shipId;
    if (shipId && canUseShipResources(ctx, args, shipId, now)) {
      // What the bag lacks comes from the cargo grid, not out of lockers (#1241).
      if (ctx.db.shipCargoContainer?.by_ship)
        for (const { container } of gridStorageOf(ctx.db, shipId))
          candidates.set(container.id, "");
      if (ctx.db.factoryLine?.by_instance && ctx.db.factoryStore?.by_line) {
        for (const line of ctx.db.factoryLine.by_instance.filter(shipId)) {
          for (const store of ctx.db.factoryStore.by_line.filter(line.id)) {
            candidates.set(store.containerId, line.id);
          }
        }
      }
    }
  }

  const sources: CrateSource[] = [];
  for (const [containerId, lineId] of [...candidates.entries()].sort((a, b) =>
    a[0] < b[0] ? -1 : 1,
  )) {
    const box = ctx.db.inventoryContainer?.id.find(containerId);
    if (!box || box.kind !== "grid") continue;
    const kits = itemsInContainer(ctx, containerId)
      .filter(
        (item) =>
          item.definitionId === (args.material ?? PATCH_KIT_DEFINITION_ID) &&
          !item.equipmentSlot &&
          !isTestCopy(ctx, item.id),
      )
      .sort(
        (a, b) =>
          (a.quantity ?? 1) - (b.quantity ?? 1) || a.id.localeCompare(b.id),
      );
    if (kits.length) sources.push({ containerId, lineId, items: kits });
  }
  return sources;
}

interface StockSource {
  row: RepairBayRow;
  state: {
    stock: Record<string, number>;
    loads?: PartLoads;
    [key: string]: unknown;
  };
  available: number;
}

function accessibleRepairBayStock(
  ctx: Context,
  args: ConsumePatchKitsArgs,
  now: bigint,
): StockSource[] {
  if (args.deckId && readStationDeckId(args.deckId)) return [];
  const shipId = args.shipId ?? args.actor.shipId;
  if (
    !shipId ||
    !ctx.db.shipRepairBay?.by_ship ||
    !canUseShipResources(ctx, args, shipId, now)
  )
    return [];
  const rows = [...ctx.db.shipRepairBay.by_ship.filter(shipId)].sort((a, b) =>
    a.deviceId < b.deviceId ? -1 : 1,
  );
  const out: StockSource[] = [];
  for (const row of rows) {
    try {
      const state = JSON.parse(row.stateJson) as {
        stock?: Record<string, number>;
        loads?: PartLoads;
        [key: string]: unknown;
      };
      const available = Math.max(
        0,
        Math.floor(state?.stock?.[PATCH_KIT_DEFINITION_ID] ?? 0),
      );
      if (available > 0 && state.stock) {
        out.push({
          row,
          state: state as StockSource["state"],
          available,
        });
      }
    } catch {
      // Ignore malformed repair bay state rows.
    }
  }
  return out;
}

/**
 * Consume `count` `"patch-kit"` units for `actor` in strict priority order:
 * carried bag first -> ship repair bay stock -> accessible crates.
 * Throws a clear `SenderError` stating how many patch kits are needed if insufficient,
 * without mutating any state.
 */
export function consumePatchKits(
  ctx: Context,
  args: ConsumePatchKitsArgs,
): ConsumePatchKitsResult {
  const { actor, count, reason, causationId } = args;
  if (!Number.isSafeInteger(count) || count <= 0)
    return { consumed: 0, fromBag: 0, fromStock: 0, fromCrates: 0 };

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const cause = { causationId, actorId: actor.id };

  // 1. Carried bag / pockets (smallest stack first so cells free cleanly).
  const bagItems = carriedPatchKits(
    ctx,
    actor.id,
    args.material ?? PATCH_KIT_DEFINITION_ID,
  );
  const bagTotal = bagItems.reduce((sum, i) => sum + (i.quantity ?? 1), 0);

  // 2. Ship repair bay stock.
  const stockSources = args.material
    ? []
    : accessibleRepairBayStock(ctx, args, now);
  const stockTotal = stockSources.reduce((sum, s) => sum + s.available, 0);

  // 3. Accessible crates.
  const crateSources = accessibleCrates(ctx, args, now);
  const crateTotal = crateSources.reduce(
    (sum, c) => sum + c.items.reduce((s, i) => s + (i.quantity ?? 1), 0),
    0,
  );

  const totalAvailable = bagTotal + stockTotal + crateTotal;
  if (totalAvailable < count) {
    if (args.material)
      throw new SenderError(`Need ${count} glass to replace this pane`);
    const shipId = args.shipId ?? actor.shipId;
    const elsewhere =
      ctx.db.shipCargoContainer?.by_ship &&
      !(args.deckId && readStationDeckId(args.deckId)) &&
      shipId &&
      canUseShipResources(ctx, args, shipId, now) &&
      goodsNotOnGrid(ctx.db, shipId, (id) => id === PATCH_KIT_DEFINITION_ID);
    throw new SenderError(
      `Need ${count} patch ${count === 1 ? "kit" : "kits"} to repair (have ${totalAvailable})` +
        (elsewhere ? `. ${elsewhere}` : ""),
    );
  }

  if (args.checkOnly)
    return { consumed: 0, fromBag: 0, fromStock: 0, fromCrates: 0 };

  let left = count;
  let fromBag = 0;
  let fromStock = 0;
  let fromCrates = 0;

  // Commit 1: carried bag items via existing `spendItemUnit` + scoped inventory sync.
  if (left > 0 && bagTotal > 0) {
    const hasScopedSync =
      !!ctx.db.inventoryContainer &&
      !!ctx.db.inventoryContainerScope &&
      !!ctx.db.inventoryItemMembership;
    const before = hasScopedSync
      ? legacyInventorySnapshot(ctx, actor.id)
      : undefined;
    for (const item of bagItems) {
      if (left <= 0) break;
      const take = Math.min(left, item.quantity ?? 1);
      for (let i = 0; i < take; i++) {
        const current = ctx.db.inventoryItem.id.find(item.id);
        if (!current) break;
        spendItemUnit(ctx, current, cause, reason);
      }
      left -= take;
      fromBag += take;
    }
    if (fromBag > 0) {
      const invState = ctx.db.inventoryState?.characterId.find(actor.id);
      if (invState) {
        ctx.db.inventoryState.characterId.update({
          ...invState,
          revision: invState.revision + 1n,
        });
      }
      if (before) synchronizeLegacyInventory(ctx, actor.id, before);
      if (ctx.db.constructionFlightDirty) {
        if (ctx.db.constructionFlightBinding)
          markCharacterFlightDirty(ctx, actor.id);
        else if (actor.shipId) markShipFlightDirty(ctx, actor.shipId);
      }
    }
  }

  // Commit 2: ship repair bay stock with lifecycle audit record.
  if (left > 0 && stockTotal > 0) {
    const shipId = args.shipId ?? actor.shipId;
    for (const source of stockSources) {
      if (left <= 0) break;
      const take = Math.min(left, source.available);
      const nextQty = source.available - take;
      if (nextQty > 0) source.state.stock[PATCH_KIT_DEFINITION_ID] = nextQty;
      else delete source.state.stock[PATCH_KIT_DEFINITION_ID];
      if (source.state.loads)
        trimLoads(source.state.loads, PATCH_KIT_DEFINITION_ID, nextQty);
      ctx.db.shipRepairBay.deviceId.update({
        ...source.row,
        revision: source.row.revision + 1n,
        stateJson: JSON.stringify(source.state),
      });
      if (ctx.db.objectLifecycle && ctx.db.lifecycleEvent) {
        recordLifecycleEvent(
          ctx,
          {
            objectId: source.row.deviceId,
            objectKind: "component",
            definitionRef: "ship-repair-bay",
            frameId: shipId,
          },
          "object.updated",
          cause,
          {
            reason,
            definitionId: PATCH_KIT_DEFINITION_ID,
            consumed: take,
            remaining: nextQty,
          },
        );
      }
      left -= take;
      fromStock += take;
    }
  }

  // Commit 3: accessible crates via existing `spendItemUnit` + membership & crate revision updates.
  if (left > 0 && crateTotal > 0) {
    const touchedCrates = new Set<string>();
    for (const crate of crateSources) {
      if (left <= 0) break;
      let crateTaken = 0;
      for (const item of crate.items) {
        if (left <= 0) break;
        const take = Math.min(left, item.quantity ?? 1);
        for (let i = 0; i < take; i++) {
          const current = ctx.db.inventoryItem.id.find(item.id);
          if (!current) break;
          const willDelete = (current.quantity ?? 1) <= 1;
          spendItemUnit(ctx, current, cause, reason);
          if (willDelete && ctx.db.inventoryItemMembership)
            ctx.db.inventoryItemMembership.itemId.delete(item.id);
        }
        left -= take;
        crateTaken += take;
        fromCrates += take;
      }
      if (crateTaken > 0) {
        touchedCrates.add(crate.containerId);
        if (crate.lineId)
          args.onLineCrate?.(crate.lineId, crate.containerId, crateTaken);
      }
    }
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
    if (
      fromCrates > 0 &&
      !(args.deckId && readStationDeckId(args.deckId)) &&
      (args.shipId ?? actor.shipId) &&
      ctx.db.constructionFlightDirty
    ) {
      markShipFlightDirty(ctx, args.shipId ?? actor.shipId);
    }
  }

  return { consumed: count, fromBag, fromStock, fromCrates };
}
