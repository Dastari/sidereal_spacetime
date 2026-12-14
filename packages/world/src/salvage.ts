/**
 * Server-authoritative lootable corpses & ship wrecks (issue #186).
 *
 * Enforces TTL-bounded corpse and wreck salvage containers, server-only
 * deterministic loot rolling (never client-seeded), spatially-filtered public
 * views (`visible_salvage_containers`, `visible_salvage_items`), race-safe
 * CAS/idempotent looting preserving item UUIDs, and scheduled expiry cleanup.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  SALVAGE_LIMITS,
  isSalvageReachable,
  parseLootTableJson,
  rollLootTable,
} from "@sidereal/sim/salvage";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { spatialCell, withinSpaceDiscovery } from "@sidereal/sim/spatial-cells";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import { canReadGame } from "./auth";
import { canAccessShipCargo } from "./cargo-containers";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { itemDefinitions } from "./item-definitions";
import { recordItemMove } from "./lifecycle";
import { spaceObserver } from "./shared-world-views";
export {
  visibleSalvageContainerProjection,
  visibleSalvageItemProjection,
} from "./salvage-tables";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Db = Context["db"];
type CharacterRow = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type ContainerRow = NonNullable<
  ReturnType<Db["inventoryContainer"]["id"]["find"]>
>;
type ItemRow = NonNullable<ReturnType<Db["inventoryItem"]["id"]["find"]>>;
type SalvageRow = NonNullable<ReturnType<Db["salvageContainer"]["id"]["find"]>>;

const MAX_RECEIPTS_PER_CHARACTER = 128;
const MAX_VISIBLE_SCAN = 512;
const MAX_ITEM_SCAN = 16_384;
const MAX_EXPIRE_SCAN = 256;
const MAX_EXPIRE_PER_TICK = 32;
const MAX_NESTING_DEPTH = 6;
const SALVAGE_GRID_WIDTH = 8;
const SALVAGE_GRID_HEIGHT = 8;
const CORPSE_MAX_MASS_KG = 500;
const WRECK_MAX_MASS_KG = 2000;

function fail(message: string): never {
  throw new SenderError(message);
}

function isCharacterDead(ctx: Pick<ReadContext, "db">, characterId: string) {
  const state = ctx.db.characterVitals?.characterId.find(characterId)?.state;
  return !!state && conditionOf(state) === "dead";
}

function requireAliveActor(ctx: Pick<Context, "db" | "sender">): CharacterRow {
  const actor = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (!actor?.connected) fail("Connected character required");
  if (isCharacterDead(ctx, actor.id)) fail("You are dead");
  return actor;
}

function validOperationId(operationId: string) {
  if (!/^[A-Za-z0-9:_-]{1,96}$/.test(operationId))
    fail("Invalid salvage operation ID");
}

function checkReceipt(
  ctx: Context,
  characterId: string,
  operationId: string,
  requestJson: string,
): { key: string; replay: boolean } {
  validOperationId(operationId);
  const key = `${characterId}:${operationId}`;
  const prior = ctx.db.salvageReceipt.key.find(key);
  if (prior) {
    if (prior.requestJson !== requestJson)
      fail("Operation ID reused with a different request");
    return { key, replay: true };
  }
  return { key, replay: false };
}

function writeReceipt(
  ctx: Context,
  key: string,
  characterId: string,
  requestJson: string,
  revision: bigint,
) {
  const existing = [...ctx.db.salvageReceipt.by_character.filter(characterId)];
  while (existing.length >= MAX_RECEIPTS_PER_CHARACTER) {
    const oldest = existing.shift()!;
    ctx.db.salvageReceipt.key.delete(oldest.key);
  }
  ctx.db.salvageReceipt.insert({
    key,
    characterId,
    requestJson,
    revision,
  });
}

function itemDims(
  defs: ReturnType<typeof itemDefinitions> | undefined,
  item: { id: string; definitionId: string; rotated: boolean },
) {
  const def = defs?.find(item);
  const w = def?.width ?? 1;
  const h = def?.height ?? 1;
  return item.rotated ? { width: h, height: w } : { width: w, height: h };
}

function findGridSlot(
  width: number,
  height: number,
  existing: readonly { x: number; y: number; w: number; h: number }[],
  itemW: number,
  itemH: number,
): { x: number; y: number; rotated: boolean } | undefined {
  const orientations: readonly { w: number; h: number; rotated: boolean }[] =
    itemW === itemH
      ? [{ w: itemW, h: itemH, rotated: false }]
      : [
          { w: itemW, h: itemH, rotated: false },
          { w: itemH, h: itemW, rotated: true },
        ];
  for (const orient of orientations) {
    for (let y = 0; y <= height - orient.h; y++) {
      for (let x = 0; x <= width - orient.w; x++) {
        const overlaps = existing.some(
          (r) =>
            x < r.x + r.w &&
            x + orient.w > r.x &&
            y < r.y + r.h &&
            y + orient.h > r.y,
        );
        if (!overlaps) return { x, y, rotated: orient.rotated };
      }
    }
  }
  return undefined;
}

function itemsInContainer(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): ItemRow[] {
  const out: ItemRow[] = [];
  let scanned = 0;
  for (const item of ctx.db.inventoryItem.iter()) {
    if (++scanned > MAX_ITEM_SCAN) break;
    if (item.containerId === containerId && !item.equipmentSlot) out.push(item);
  }
  return out;
}

function unownedItemsInContainer(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): ItemRow[] {
  const source = ctx.db.inventoryItem.by_character
    ? ctx.db.inventoryItem.by_character.filter("")
    : ctx.db.inventoryItem.iter();
  const out: ItemRow[] = [];
  let scanned = 0;
  for (const item of source) {
    if (++scanned > MAX_ITEM_SCAN) break;
    if (item.containerId === containerId && !item.equipmentSlot) out.push(item);
  }
  return out;
}

function isPersonalContainerCarried(
  ctx: Pick<ReadContext, "db">,
  container: ContainerRow,
  depth = 0,
): boolean {
  if (depth > MAX_NESTING_DEPTH) return false;
  if (!container.parentItemId) return container.carried;
  const parentItem = ctx.db.inventoryItem.id.find(container.parentItemId);
  if (!parentItem) return false;
  if (parentItem.equipmentSlot) return true;
  const parentContainer = ctx.db.inventoryContainer.id.find(
    parentItem.containerId,
  );
  return parentContainer
    ? isPersonalContainerCarried(ctx, parentContainer, depth + 1)
    : false;
}

function containerMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions> | undefined,
  containerId: string,
): number {
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) return 0;
  if (container.kind === "liquid")
    return (
      container.amountLitres *
      (LIQUID_DENSITY_KG_PER_LITRE[container.liquidType] ?? 0)
    );
  let total = 0;
  for (const item of itemsInContainer(ctx, containerId)) {
    const def = defs?.find(item);
    total += (def?.massKg ?? 1) * (item.quantity ?? 1);
  }
  return total;
}

function carriedMassKg(
  ctx: Pick<ReadContext, "db">,
  defs: ReturnType<typeof itemDefinitions> | undefined,
  characterId: string,
): number {
  const carriedIds = new Set<string>();
  for (const c of ctx.db.inventoryContainer.by_character.filter(characterId)) {
    if (isPersonalContainerCarried(ctx, c)) carriedIds.add(c.id);
  }
  let total = 0;
  for (const item of ctx.db.inventoryItem.by_character.filter(characterId)) {
    if (!item.equipmentSlot && !carriedIds.has(item.containerId)) continue;
    const def = defs?.find(item);
    total += (def?.massKg ?? 1) * (item.quantity ?? 1);
  }
  return total;
}

function projectSalvage(row: SalvageRow) {
  return {
    id: row.id,
    kind: row.kind,
    sourceName: row.sourceName,
    systemId: row.systemId,
    shipId: row.shipId,
    deckId: row.deckId,
    x: row.x,
    y: row.y,
    containerId: row.containerId,
    expiresMicros: row.expiresMicros,
    revision: row.revision,
  };
}

export interface CorpseSalvageLocation {
  readonly systemId?: string;
  readonly shipId?: string;
  readonly deckId?: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Spawn a TTL-bounded corpse salvage container at a dying character's deck or EVA
 * coordinates. Safe and idempotent when invoked from `character-death.ts` (never
 * modifies the character's personal inventory rows).
 */
export function spawnCorpseSalvage(
  ctx: Context,
  characterId: string,
  location?: CorpseSalvageLocation,
): SalvageRow | undefined {
  if (!ctx.db.salvageContainer || !ctx.db.inventoryContainer) return undefined;
  const actor = ctx.db.character.id.find(characterId);
  if (!actor) return undefined;

  let systemId = "";
  let shipId = "";
  let deckId = "";
  let x = 0;
  let y = 0;

  if (location) {
    systemId = location.systemId ?? "";
    shipId = location.shipId ?? "";
    deckId = location.deckId ?? "";
    x = location.x;
    y = location.y;
  } else {
    const eva = ctx.db.evaBody?.characterId.find(characterId);
    if (eva) {
      systemId = eva.systemId;
      shipId = "";
      deckId = "";
      x = eva.x;
      y = eva.y;
    } else {
      const loc = ctx.db.constructionLocation?.characterId.find(characterId);
      const admission = ctx.db.worldAdmission?.characterId.find(characterId);
      const motion = actor.shipId
        ? ctx.db.shipWorldMotion?.shipId.find(actor.shipId)
        : undefined;
      systemId = admission?.systemId ?? motion?.systemId ?? "";
      shipId = actor.shipId;
      deckId = loc?.deckId ?? "";
      x = actor.localX;
      y = actor.localY;
    }
  }

  if (!Number.isFinite(x) || !Number.isFinite(y)) return undefined;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const expiresMicros = now + SALVAGE_LIMITS.corpseTtlMicros;

  // Idempotency guard against duplicate death-hook calls on the same tick.
  const scanPool = shipId
    ? ctx.db.salvageContainer.by_ship.filter(shipId)
    : systemId
      ? ctx.db.salvageContainer.by_system.filter(systemId)
      : ctx.db.salvageContainer.iter();
  for (const existing of scanPool) {
    if (
      existing.kind === "corpse" &&
      existing.sourceId === characterId &&
      existing.expiresMicros === expiresMicros
    )
      return existing;
  }

  let cellX = 0n;
  let cellY = 0n;
  if (!shipId) {
    try {
      const cell = spatialCell({ x, y });
      cellX = BigInt(cell.cellX);
      cellY = BigInt(cell.cellY);
    } catch {
      return undefined;
    }
  }

  const salvageId = ctx.newUuidV4().toString();
  const containerId = ctx.newUuidV4().toString();
  const sourceName = `${actor.name}'s Corpse`;

  ctx.db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: sourceName,
    width: SALVAGE_GRID_WIDTH,
    height: SALVAGE_GRID_HEIGHT,
    maxMassKg: CORPSE_MAX_MASS_KG,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId,
    localX: x,
    localY: y,
    carried: false,
  });

  const row: SalvageRow = {
    id: salvageId,
    kind: "corpse",
    sourceId: characterId,
    sourceName,
    systemId,
    shipId,
    deckId,
    x,
    y,
    cellX,
    cellY,
    containerId,
    expiresMicros,
    revision: 1n,
  };
  ctx.db.salvageContainer.insert(row);
  return row;
}

/**
 * Spawn a TTL-bounded ship wreck salvage container in space and authoritatively roll
 * any configured `LOOT_TABLE_KIND` entries on the server using a server-derived seed.
 */
export function spawnShipWreckSalvage(
  ctx: Context,
  shipId: string,
  systemId: string,
  x: number,
  y: number,
  lootTableJson?: string,
): SalvageRow {
  if (!systemId) fail("Ship wreck requires a valid system ID");
  let cell: { cellX: number; cellY: number };
  try {
    cell = spatialCell({ x, y });
  } catch {
    fail("Ship wreck coordinates must be finite and within system bounds");
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const salvageId = ctx.newUuidV4().toString();
  const containerId = ctx.newUuidV4().toString();
  const ship = shipId ? ctx.db.ship?.id.find(shipId) : undefined;
  const sourceName = ship?.name ? `${ship.name} Wreck` : "Ship Wreck";

  ctx.db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: sourceName,
    width: SALVAGE_GRID_WIDTH,
    height: SALVAGE_GRID_HEIGHT,
    maxMassKg: WRECK_MAX_MASS_KG,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: x,
    localY: y,
    carried: false,
  });

  const row: SalvageRow = {
    id: salvageId,
    kind: "ship_wreck",
    sourceId: shipId,
    sourceName,
    systemId,
    shipId: "",
    deckId: "",
    x,
    y,
    cellX: BigInt(cell.cellX),
    cellY: BigInt(cell.cellY),
    containerId,
    expiresMicros: now + SALVAGE_LIMITS.shipWreckTtlMicros,
    revision: 1n,
  };
  ctx.db.salvageContainer.insert(row);

  if (lootTableJson && lootTableJson.trim().length > 0) {
    let table: ReturnType<typeof parseLootTableJson>;
    try {
      table = parseLootTableJson(lootTableJson);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Invalid loot table JSON");
    }
    // Server-derived deterministic seed (server UUID + shipId + server timestamp).
    const serverSeed = `${salvageId}:${shipId}:${now.toString()}`;
    const rolled = rollLootTable(serverSeed, table, {
      maxItems: SALVAGE_LIMITS.maxItemsPerSalvage,
    });
    const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
    const occupied: { x: number; y: number; w: number; h: number }[] = [];

    for (const drop of rolled) {
      const def = defs?.find({ id: "", definitionId: drop.itemId });
      const w = def?.width ?? 1;
      const h = def?.height ?? 1;
      const slot = findGridSlot(
        SALVAGE_GRID_WIDTH,
        SALVAGE_GRID_HEIGHT,
        occupied,
        w,
        h,
      );
      if (!slot) break;
      const itemId = ctx.newUuidV4().toString();
      if (ctx.db.inventoryItemPin && defs && def) {
        const pin = defs.pin({ id: itemId, definitionId: drop.itemId });
        ctx.db.inventoryItemPin.insert({
          itemId,
          definitionId: drop.itemId,
          itemRevision: pin.itemRevision,
          weaponRevision: pin.weaponRevision,
          source: "salvage",
          pinnedMicros: now,
        });
      }
      ctx.db.inventoryItem.insert({
        id: itemId,
        characterId: "",
        definitionId: drop.itemId,
        containerId,
        equipmentSlot: "",
        x: slot.x,
        y: slot.y,
        rotated: slot.rotated,
        quantity: drop.quantity,
      });
      if (ctx.db.inventoryItemMembership) {
        ctx.db.inventoryItemMembership.insert({
          itemId,
          revision: 1n,
          containerId,
          rootContainerId: containerId,
          rootCharacterId: "",
        });
      }
      occupied.push({
        x: slot.x,
        y: slot.y,
        w: slot.rotated ? h : w,
        h: slot.rotated ? w : h,
      });
    }
  }

  return row;
}

export interface LootSalvageItemArgs {
  salvageId: string;
  itemId: string;
  targetContainerId: string;
  expectedRevision: bigint;
  operationId: string;
}

/**
 * Race-safe transfer of an item from a reachable non-expired salvage container into
 * an actor's owned/accessible reachable container, preserving the exact item UUID
 * and bumping `salvage_container.revision`.
 */
export function lootSalvageItem(ctx: Context, args: LootSalvageItemArgs) {
  const actor = requireAliveActor(ctx);
  if (!args.salvageId || !args.itemId || !args.targetContainerId)
    fail("Salvage ID, item ID, and target container ID are required");

  const requestJson = JSON.stringify([
    "loot-salvage-item-v1",
    args.salvageId,
    args.itemId,
    args.targetContainerId,
    args.expectedRevision.toString(),
  ]);
  const receipt = checkReceipt(ctx, actor.id, args.operationId, requestJson);
  if (receipt.replay) return;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const salvage = ctx.db.salvageContainer.id.find(args.salvageId);
  if (!salvage) fail("Salvage container not found");
  if (salvage.expiresMicros <= now) fail("Salvage container has expired");
  if (salvage.revision !== args.expectedRevision)
    fail("Salvage container revision conflict");

  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  if (salvage.shipId) {
    if (eva || actor.shipId !== salvage.shipId)
      fail("Board the ship containing this salvage to loot it");
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    if (loc && salvage.deckId && loc.deckId !== salvage.deckId)
      fail("Move onto the salvage deck to loot it");
    if (ctx.db.constructionInstance?.id.find(salvage.shipId)) {
      const deckId = loc?.deckId ?? salvage.deckId;
      if (
        !ownedGameShipAccess(ctx, salvage.shipId, deckId, now).readInterior &&
        !acceptedPassengerAccess(ctx, actor.id).readInterior
      )
        fail("Ship interior access required to loot this salvage");
    }
    if (
      !isSalvageReachable(
        { x: actor.localX, y: actor.localY },
        { x: salvage.x, y: salvage.y },
        false,
      )
    )
      fail(
        `Move within ${SALVAGE_LIMITS.maxReachAboardM} m of the salvage to loot it`,
      );
  } else {
    if (!eva || eva.systemId !== salvage.systemId)
      fail("EVA in the same system is required to loot space salvage");
    if (
      !isSalvageReachable(
        { x: eva.x, y: eva.y },
        { x: salvage.x, y: salvage.y },
        true,
      )
    )
      fail(
        `Move within ${SALVAGE_LIMITS.maxReachEvaM} m in EVA to loot this salvage`,
      );
  }

  const item = ctx.db.inventoryItem.id.find(args.itemId);
  if (!item || item.containerId !== salvage.containerId || item.equipmentSlot)
    fail("Item not found in salvage container");

  if (args.targetContainerId === salvage.containerId)
    fail("Target container must differ from the salvage container");
  const dest = ctx.db.inventoryContainer.id.find(args.targetContainerId);
  if (!dest || dest.kind !== "grid") fail("Target container unavailable");

  // Prevent looting directly into another salvage container.
  for (const otherSalvage of ctx.db.salvageContainer.iter()) {
    if (otherSalvage.containerId === dest.id)
      fail("Cannot loot into another salvage container");
  }

  let destOwnerId = "";
  let destCarried = false;
  let destShipId = "";
  const cargoRow = ctx.db.shipCargoContainer?.id.find(dest.id);

  if (dest.characterId) {
    if (dest.characterId !== actor.id)
      fail("Target personal container access denied");
    destOwnerId = actor.id;
    destCarried = isPersonalContainerCarried(ctx, dest);
    if (!destCarried) {
      if (eva || dest.shipId !== actor.shipId)
        fail("Move near your target container to store looted items");
      if (
        Math.hypot(actor.localX - dest.localX, actor.localY - dest.localY) >
        SCOPED_INVENTORY_LIMITS.reachM + 1e-6
      )
        fail("Target container is out of reach");
    }
  } else {
    destShipId = cargoRow?.shipId ?? dest.shipId;
    if (!destShipId || !canAccessShipCargo(ctx, destShipId, actor, now))
      fail("Target ship container access denied");
    if (eva || actor.shipId !== destShipId)
      fail("Board the target ship to loot into its cargo container");
    const dist = Math.hypot(
      actor.localX - dest.localX,
      actor.localY - dest.localY,
    );
    if (dist > SALVAGE_LIMITS.maxReachAboardM + 1e-6)
      fail("Target ship container is out of reach");
  }

  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
  const def = defs?.find(item);
  const itemW = def?.width ?? 1;
  const itemH = def?.height ?? 1;
  const itemMassKg = (def?.massKg ?? 1) * (item.quantity ?? 1);

  const destItems = itemsInContainer(ctx, dest.id);
  const destMassBefore = containerMassKg(ctx, defs, dest.id);
  if (destMassBefore + itemMassKg > dest.maxMassKg + 1e-8)
    fail("Target container mass limit exceeded");

  if (destCarried) {
    const carriedBefore = carriedMassKg(ctx, defs, actor.id);
    if (carriedBefore + itemMassKg > CHARACTER_CARRY_LIMIT_KG + 1e-8)
      fail("Character carry weight limit exceeded");
  }

  if (cargoRow) {
    const spec = cargoContainerSpec(cargoRow.sizeClass);
    if (spec) {
      let usedCells = 0;
      for (const existingItem of destItems) {
        const d = itemDims(defs, existingItem);
        usedCells += d.width * d.height;
      }
      if (usedCells + itemW * itemH > spec.slotCount)
        fail("Target cargo container slot capacity reached");
    }
  }

  const occupied = destItems.map((existingItem) => {
    const d = itemDims(defs, existingItem);
    return { x: existingItem.x, y: existingItem.y, w: d.width, h: d.height };
  });
  const placement = findGridSlot(
    dest.width,
    dest.height,
    occupied,
    itemW,
    itemH,
  );
  if (!placement) fail("No room in target container");

  // Atomic commit preserving exact item UUID.
  const moved: ItemRow = {
    ...item,
    characterId: destOwnerId,
    containerId: dest.id,
    equipmentSlot: "",
    x: placement.x,
    y: placement.y,
    rotated: placement.rotated,
  };
  ctx.db.inventoryItem.id.update(moved);

  if (ctx.db.objectLifecycle)
    recordItemMove(ctx, item, moved, {
      causationId: `salvage-loot:${args.operationId}`,
      actorId: actor.id,
    });

  const destScope = ctx.db.inventoryContainerScope?.containerId.find(dest.id);
  const destRootId = destScope?.rootContainerId ?? dest.id;
  if (ctx.db.inventoryItemMembership) {
    const mem = ctx.db.inventoryItemMembership.itemId.find(item.id);
    if (mem) {
      ctx.db.inventoryItemMembership.itemId.update({
        ...mem,
        containerId: dest.id,
        rootContainerId: destRootId,
        rootCharacterId: destOwnerId,
        revision: mem.revision + 1n,
      });
    } else {
      ctx.db.inventoryItemMembership.insert({
        itemId: item.id,
        revision: 1n,
        containerId: dest.id,
        rootContainerId: destRootId,
        rootCharacterId: destOwnerId,
      });
    }
  }

  const nextSalvageRevision = salvage.revision + 1n;
  ctx.db.salvageContainer.id.update({
    ...salvage,
    revision: nextSalvageRevision,
  });

  if (cargoRow) {
    ctx.db.shipCargoContainer.id.update({
      ...cargoRow,
      revision: cargoRow.revision + 1n,
      updatedMicros: now,
    });
  }
  if (destScope) {
    ctx.db.inventoryContainerScope.containerId.update({
      ...destScope,
      revision: destScope.revision + 1n,
    });
  }
  if (destOwnerId && ctx.db.inventoryState) {
    const state = ctx.db.inventoryState.characterId.find(destOwnerId);
    if (state)
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
  }

  if (ctx.db.constructionFlightBinding) {
    if (destShipId) markShipFlightDirty(ctx, destShipId);
    if (destOwnerId) markCharacterFlightDirty(ctx, destOwnerId);
  }

  writeReceipt(ctx, receipt.key, actor.id, requestJson, nextSalvageRevision);
}

/**
 * Scheduled tick step: removes expired salvage containers together with their
 * unowned items, backing containers, and any active tractor beam links targeting them.
 */
export function expireSalvageContainers(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const expired: SalvageRow[] = [];
  let scanned = 0;

  for (const row of ctx.db.salvageContainer.iter()) {
    if (++scanned > MAX_EXPIRE_SCAN || expired.length >= MAX_EXPIRE_PER_TICK)
      break;
    if (row.expiresMicros <= now) expired.push(row);
  }

  for (const row of expired) {
    if (ctx.db.tractorBeamLink?.by_target) {
      const holders: string[] = [];
      for (const link of ctx.db.tractorBeamLink.by_target.filter([
        "salvage_container",
        row.id,
      ]))
        holders.push(link.characterId);
      for (const characterId of holders)
        ctx.db.tractorBeamLink.characterId.delete(characterId);
    }

    const leftoverItems = unownedItemsInContainer(ctx, row.containerId);
    for (const item of leftoverItems) {
      if (item.characterId !== "") continue;
      ctx.db.inventoryItem.id.delete(item.id);
      if (ctx.db.inventoryItemMembership?.itemId.find(item.id))
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      if (ctx.db.inventoryItemPin?.itemId.find(item.id))
        ctx.db.inventoryItemPin.itemId.delete(item.id);
    }

    if (ctx.db.inventoryContainerScope?.containerId.find(row.containerId))
      ctx.db.inventoryContainerScope.containerId.delete(row.containerId);
    if (ctx.db.inventoryContainer?.id.find(row.containerId))
      ctx.db.inventoryContainer.id.delete(row.containerId);
    ctx.db.salvageContainer.id.delete(row.id);
  }
}

/**
 * Public filtered view: salvage containers on the viewer's current admitted deck/ship
 * or in nearby space cells via `spaceObserver`.
 */
export function visibleSalvageContainers(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = [...ctx.db.character.by_owner.filter(ctx.sender)][0];
  if (!actor?.connected) return [];

  const found = new Map<string, ReturnType<typeof projectSalvage>>();
  const eva = ctx.db.evaBody?.characterId.find(actor.id);

  if (!eva && actor.shipId) {
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    const hasInstance = Boolean(
      ctx.db.constructionInstance?.id.find(actor.shipId),
    );
    const interiorAllowed = !hasInstance
      ? true
      : ownedGameShipAccess(ctx, actor.shipId, loc?.deckId ?? "")
          .readInterior || acceptedPassengerAccess(ctx, actor.id).readInterior;

    if (interiorAllowed) {
      let scanned = 0;
      for (const row of ctx.db.salvageContainer.by_ship.filter(actor.shipId)) {
        if (++scanned > MAX_VISIBLE_SCAN) break;
        if (loc?.deckId && row.deckId && row.deckId !== loc.deckId) continue;
        found.set(row.id, projectSalvage(row));
      }
    }
  }

  const origin = ctx.db.worldAdmission ? spaceObserver(ctx) : undefined;
  if (origin) {
    let examined = 0;
    scan: for (const cell of origin.cells) {
      for (const row of ctx.db.salvageContainer.by_cell.filter([
        origin.admitted.systemId,
        BigInt(cell.cellX),
        BigInt(cell.cellY),
      ])) {
        if (++examined > MAX_VISIBLE_SCAN) break scan;
        if (row.shipId !== "" || row.systemId !== origin.admitted.systemId)
          continue;
        try {
          if (withinSpaceDiscovery(origin.point, row))
            found.set(row.id, projectSalvage(row));
        } catch {
          continue;
        }
      }
    }
  }

  return [...found.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

/**
 * Public filtered view: items contained inside salvage containers currently visible
 * to the requesting observer.
 */
export function visibleSalvageItems(ctx: ReadContext) {
  const containers = visibleSalvageContainers(ctx);
  if (containers.length === 0) return [];

  const salvageByContainerId = new Map<string, string>();
  for (const c of containers) salvageByContainerId.set(c.containerId, c.id);

  const source = ctx.db.inventoryItem.by_character
    ? ctx.db.inventoryItem.by_character.filter("")
    : ctx.db.inventoryItem.iter();
  const out: {
    id: string;
    salvageId: string;
    containerId: string;
    definitionId: string;
    x: number;
    y: number;
    rotated: boolean;
    quantity: number;
  }[] = [];

  let scanned = 0;
  for (const item of source) {
    if (++scanned > MAX_ITEM_SCAN) break;
    if (item.equipmentSlot) continue;
    const salvageId = salvageByContainerId.get(item.containerId);
    if (!salvageId) continue;
    out.push({
      id: item.id,
      salvageId,
      containerId: item.containerId,
      definitionId: item.definitionId,
      x: item.x,
      y: item.y,
      rotated: item.rotated,
      quantity: item.quantity ?? 1,
    });
  }

  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
