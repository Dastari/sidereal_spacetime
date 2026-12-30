import { publicRockId } from "./public-rock";
import { VICINITY_STEP_M, vicinityOf } from "./ship-place";
import {
  gradeMark,
  stockId,
  stockGrade,
} from "@sidereal/content/material-stock";
/**
 * Server-authoritative lootable corpses & ship wrecks (issue #186).
 *
 * Enforces TTL-bounded corpse and wreck salvage containers, server-only
 * deterministic loot rolling (never client-seeded), spatially-filtered public
 * views (`visible_salvage_containers`, `visible_salvage_items`), race-safe
 * CAS/idempotent looting preserving item UUIDs, and scheduled expiry cleanup.
 */
import {
  Range,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { carryLimitOf } from "./ability-state";
import type world from "./index";
import { factionGear } from "./faction-gear";
import { questDeed } from "./rules/quests";
import { activeCharacterFor } from "./active-character";
import {
  HOLD_REFUSAL,
  SALVAGE_LIMITS,
  isSalvageReachable,
  parseLootTableJson,
  rollLootTable,
} from "@sidereal/sim/salvage";
import {
  checkDefinitionCompatibleWithSlot,
  slotForPlacement,
  parseContainerSlotPolicy,
  planSlotPolicyStock,
} from "@sidereal/sim/inventory-slot-policy";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import type { Bill } from "@sidereal/content/manufacturing";
import {
  addDebris,
  debrisKindOf,
  readDebris,
  writeDebris,
  type Debris,
} from "@sidereal/content/salvage-debris";
import { SHIP_AMMO_DEFINITIONS } from "@sidereal/content/ship-ammunition";
import { cargoStackLimit } from "@sidereal/sim/inventory";
import { AMMO_MAGAZINE_KIND } from "@sidereal/sim/ship-ammo-store";
import { isPlayerCargoSizeClass } from "@sidereal/content/cargo-containers";
import { cargoContainerSpec } from "@sidereal/sim/cargo-containers";
import { readShipArmament } from "./ship-mount-activation";
import { salvageProjectors } from "@sidereal/sim/salvage-projector";
import { shipToWorld } from "@sidereal/sim/eva";
import { conditionOf } from "@sidereal/sim/combat-damage";
import { SCOPED_INVENTORY_LIMITS } from "@sidereal/sim/scoped-inventory";
import { CRAFTED_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import {
  SPACE_DISCOVERY_RADIUS_METERS,
  spatialCell,
  withinSpaceDiscovery,
} from "@sidereal/sim/spatial-cells";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import { isTestCopy } from "./armoury";
import { canReadGame } from "./auth";
import { CRATE_SEALED, crateInStationBeam, crateSealed } from "./cargo-in-beam";
import { hatchFreight } from "./giant-freight";
import { giantsIn } from "./giant-asteroids";
import { gridStorageOf } from "./grid-storage";
import { canAccessShipCargo } from "./cargo-containers";
import {
  markCharacterFlightDirty,
  markShipFlightDirty,
} from "./construction-flight-dirty";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { acceptedStationVisitorAccess } from "./construction-passenger-views";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { resolveInteriorVisibility } from "./interior-visibility";
import { itemDefinitions } from "./item-definitions";
import { lootSeed } from "./lasting-secret";
import {
  recordItemMove,
  recordLifecycleEvent,
  type LifecycleCause,
} from "./lifecycle";
import { createRoll, forgetRoll } from "./item-rolls";
import {
  bindPickedUp,
  crateBindings,
  holdsBoundItem,
  requireBoundMove,
} from "./item-binding";
import { freightPlace, landFreight } from "./crew-carry";
import { prefabCargoGrids } from "@sidereal/content/ship-prefab";
import {
  containerContentsMassKg,
  itemNestedContentsMassKg,
} from "./tractor-beam";
import { mayAboard } from "./ship-crew-access";
import { spaceObserver, visibleShipIds } from "./shared-world-views";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionOf } from "./ship-motion";
import { stationDeckOf, stationPlace, stationSight } from "./station-visit";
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
const SALVAGE_GRID_WIDTH = SALVAGE_LIMITS.gridWidth;
const SALVAGE_GRID_HEIGHT = SALVAGE_LIMITS.gridHeight;
const CORPSE_MAX_MASS_KG = 500;
const WRECK_MAX_MASS_KG = SALVAGE_LIMITS.maxMassKg;

function fail(message: string): never {
  throw new SenderError(message);
}

function isCharacterDead(ctx: Pick<ReadContext, "db">, characterId: string) {
  const state = ctx.db.characterVitals?.characterId.find(characterId)?.state;
  return !!state && conditionOf(state) === "dead";
}

function requireAliveActor(ctx: Pick<Context, "db" | "sender">): CharacterRow {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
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

export function findGridSlot(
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
  const source = ctx.db.inventoryItem.by_container
    ? ctx.db.inventoryItem.by_container.filter(containerId)
    : ctx.db.inventoryItem.iter();
  const out: ItemRow[] = [];
  let scanned = 0;
  for (const item of source) {
    if (++scanned > MAX_ITEM_SCAN) break;
    if (item.containerId === containerId && !item.equipmentSlot) out.push(item);
  }
  return out;
}

function unownedItemsInContainer(
  ctx: Pick<ReadContext, "db">,
  containerId: string,
): ItemRow[] {
  const source = ctx.db.inventoryItem.by_container
    ? ctx.db.inventoryItem.by_container.filter(containerId)
    : ctx.db.inventoryItem.by_character
      ? ctx.db.inventoryItem.by_character.filter("")
      : ctx.db.inventoryItem.iter();
  const out: ItemRow[] = [];
  let scanned = 0;
  for (const item of source) {
    if (++scanned > MAX_ITEM_SCAN) break;
    if (
      item.containerId === containerId &&
      item.characterId === "" &&
      !item.equipmentSlot
    )
      out.push(item);
  }
  return out;
}

function registerSalvageExpiry(
  ctx: Pick<Context, "db">,
  salvageId: string,
  expiresMicros: bigint,
) {
  if (!ctx.db.salvageExpirySchedule?.salvageId) return;
  const row = { salvageId, expiresMicros };
  if (ctx.db.salvageExpirySchedule.salvageId.find(salvageId))
    ctx.db.salvageExpirySchedule.salvageId.update(row);
  else ctx.db.salvageExpirySchedule.insert(row);
}

function unregisterSalvageExpiry(ctx: Pick<Context, "db">, salvageId: string) {
  if (ctx.db.salvageExpirySchedule?.salvageId.find(salvageId))
    ctx.db.salvageExpirySchedule.salvageId.delete(salvageId);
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
  contents?: ItemRow[],
): number {
  const container = ctx.db.inventoryContainer.id.find(containerId);
  if (!container) return 0;
  if (container.kind === "liquid")
    return (
      container.amountLitres *
      (LIQUID_DENSITY_KG_PER_LITRE[container.liquidType] ?? 0)
    );
  let total = 0;
  for (const item of contents ?? itemsInContainer(ctx, containerId)) {
    const def = defs?.find(item);
    const nested = itemNestedContentsMassKg(ctx, item.id);
    if (!nested.ok) return Infinity;
    total += (def?.massKg ?? 1) * (item.quantity ?? 1) + nested.massKg;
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

/** What everything in a pile weighs. */
export function pileMassKg(ctx: Context, pile: SalvageRow) {
  if (pile.id.startsWith("load:")) {
    const crate = ctx.db.shipCargoContainer.id.find(pile.containerId),
      contents = containerContentsMassKg(ctx, pile.containerId);
    return (
      (crate ? cargoContainerSpec(crate.sizeClass)!.tareMassKg : 0) +
      (contents.ok ? contents.massKg : Infinity)
    );
  }
  return containerMassKg(ctx, itemDefinitions(ctx), pile.containerId);
}

/** The body of a player holds nothing, and a wreck can be emptied: nobody is told of those. */
export function holdsLoot(ctx: Pick<ReadContext, "db">, containerId: string) {
  // Only stand-ins without the index: the items view looks through everything itself.
  if (!ctx.db.inventoryItem?.by_container) return true;
  for (const item of ctx.db.inventoryItem.by_container.filter(containerId))
    if (!item.equipmentSlot && item.characterId === "") return true;
  return false;
}

function oreReach(ctx: ReadContext, actor: CharacterRow) {
  const id = actor.shipId;
  const seat = id && ctx.db.station.shipId.find(id);
  if (
    !seat ||
    !seat.operational ||
    seat.occupantId !== actor.id ||
    !canAccessShipCargo(ctx, id, actor)
  )
    return;
  const pose = shipMotionOf(ctx.db, id);
  const rig = pose && readShipArmament(ctx, id);
  if (!pose || !rig) return;
  const beams = salvageProjectors(rig.doc, rig.catalog, rig.installed).map(
    ({ at, rangeM }) => {
      const [x, y] = shipToWorld(pose, at);
      return { x, y, rangeM };
    },
  );
  const defs = itemDefinitions(ctx);
  return (row: SalvageRow) =>
    row.systemId === pose.systemId &&
    beams.some(({ x, y, rangeM }) => Math.hypot(row.x - x, row.y - y) <= rangeM)
      ? containerMassKg(ctx, defs, row.containerId)
      : 0;
}

function projectSalvage(
  ctx: Pick<ReadContext, "db">,
  row: SalvageRow,
  looseKg: number,
  actor: CharacterRow,
  seesShip: (shipId: string) => boolean,
) {
  const route = ctx.db.salvageIntake?.salvageId.find(row.id);
  const seen = route && seesShip(route.shipId);
  const beam =
    !route || seen ? ctx.db.shipSalvageBeam?.salvageId.find(row.id) : undefined;
  let pullPath = seen ? route.path : "";
  if (
    seen &&
    !ctx.db.ship.id.find(route.shipId)?.owner.isEqual(actor.owner) &&
    !(
      actor.shipId === route.shipId &&
      mayAboard(
        { db: ctx.db, sender: actor.owner },
        actor.id,
        route.shipId,
        "cargo",
      )
    )
  ) {
    // Exterior observers see the handover, never the grid position of the receiving crate.
    const path = JSON.parse(pullPath);
    if (path.phase === "inside") {
      path.points = path.points.slice(0, route.doorId ? 3 : 1);
      pullPath = JSON.stringify(path);
    }
  }
  return {
    id: row.id,
    kind: row.kind === "hatch_freight" ? "loot_crate" : row.kind,
    sourceName: row.sourceName,
    systemId: row.systemId,
    shipId: row.shipId,
    deckId: row.deckId,
    x: row.x,
    y: row.y,
    containerId: row.containerId,
    expiresMicros: row.expiresMicros,
    revision: row.revision,
    theme: row.theme,
    debris: row.debris,
    pullPath,
    pullStartMicros: seen ? route.startMicros : 0n,
    pullNotice:
      seen && (actor.id === route.characterId || row.id.startsWith("floor:"))
        ? route.notice
        : "",
    pulledBy: beam?.shipId ?? "",
    pulledMount: beam?.mountId ?? "",
    pullSeconds: beam ? Number(beam.endMicros - beam.startMicros) / 1e6 : 0,
    // Fractures carry their original rock id before the first tilde.
    oreRock: looseKg > 0 ? publicRockId(row.sourceId.split("~", 1)[0]!) : "",
    looseKg,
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
        ? shipMotionOf(ctx.db, actor.shipId)
        : undefined;
      systemId = admission?.systemId ?? motion?.systemId ?? "";
      shipId = actor.shipId;
      deckId = loc?.deckId ?? stationDeckOf(ctx, characterId) ?? "";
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
    theme: "",
    debris: "",
  };
  ctx.db.salvageContainer.insert(row);
  registerSalvageExpiry(ctx, row.id, row.expiresMicros);
  return row;
}

/** Colours and pieces of what is left of a whole ship. */
function wreckOf(ctx: Pick<Context, "db">, shipId: string) {
  const ship =
    shipId && ctx.db.constructionInstance
      ? shipPrefabBinding(ctx.db, shipId)
      : null;
  let debris: Debris = { hull: 200 };
  for (const { component } of ship?.doc.mounts ?? []) {
    const kg = Math.round((ship!.catalog.get(component)?.massKg ?? 0) / 10);
    debris = addDebris(debris, { [debrisKindOf(component)]: kg });
  }
  return { theme: ship?.doc.theme ?? "", debris: writeDebris(debris) };
}

/** The space claim ends here. A fresh deck ID lets a collecting pilot
 * continue the order. The inventory root and its items keep their UUIDs. */
export function stageParcel(
  ctx: Context,
  salvageId: string,
  shipId: string,
  deckId: string,
  [x, y]: readonly number[],
) {
  const pile = ctx.db.salvageContainer.id.find(salvageId)!;
  const root = ctx.db.inventoryContainer.id.find(pile.containerId)!;
  const id = "floor:" + salvageId,
    expiresMicros = (1n << 63n) - 1n;
  unregisterSalvageExpiry(ctx, salvageId);
  ctx.db.salvageContainer.id.delete(salvageId);
  ctx.db.salvageContainer.insert({
    ...pile,
    id,
    shipId,
    deckId,
    x,
    y,
    cellX: 0n,
    cellY: 0n,
    expiresMicros,
    revision: pile.revision + 1n,
  });
  registerSalvageExpiry(ctx, id, expiresMicros);
  ctx.db.inventoryContainer.id.update({
    ...root,
    shipId,
    localX: x,
    localY: y,
  });
  markShipFlightDirty(ctx, shipId);
  return id;
}

/** Deck parcels survive the same destruction that creates the wreck.
 * Return each root beside it, even when there is no space in the wreck. */
function spillFreight(
  ctx: Context,
  shipId: string,
  systemId: string,
  x: number,
  y: number,
) {
  if (!shipId) return;
  for (const pile of [
    ...(ctx.db.salvageContainer?.by_ship?.filter(shipId) ?? []),
  ]) {
    if (!pile.id.startsWith("floor:")) continue;
    const { cellX, cellY } = spatialCell({ x, y }),
      id = pile.id.slice(6);
    const expiresMicros =
      ctx.timestamp.microsSinceUnixEpoch + SALVAGE_LIMITS.shipWreckTtlMicros;
    const root = ctx.db.inventoryContainer.id.find(pile.containerId)!;
    ctx.db.inventoryContainer.id.update({
      ...root,
      shipId: "",
      localX: x,
      localY: y,
    });
    ctx.db.salvageIntake.salvageId.delete(pile.id);
    unregisterSalvageExpiry(ctx, pile.id);
    ctx.db.salvageContainer.id.delete(pile.id);
    ctx.db.salvageContainer.insert({
      ...pile,
      id,
      shipId: "",
      deckId: "",
      systemId,
      x,
      y,
      cellX: BigInt(cellX),
      cellY: BigInt(cellY),
      expiresMicros,
      revision: pile.revision + 1n,
    });
    registerSalvageExpiry(ctx, id, expiresMicros);
  }
}

/** A pile in space with nothing in it yet. */
function newPile(
  ctx: Context,
  of: {
    kind: "ship_wreck" | "scrap" | "ore_chunk" | "loot_crate";
    sourceId: string;
    sourceName: string;
    systemId: string;
    x: number;
    y: number;
    ttlMicros: bigint;
    theme: string;
    debris: string;
  },
): SalvageRow {
  const { ttlMicros, ...rest } = of;
  const { cellX, cellY } = spatialCell(of);
  const containerId = ctx.newUuidV4().toString();
  ctx.db.inventoryContainer.insert({
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: of.sourceName,
    width: SALVAGE_GRID_WIDTH,
    height: SALVAGE_GRID_HEIGHT,
    maxMassKg: WRECK_MAX_MASS_KG,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: "",
    localX: of.x,
    localY: of.y,
    carried: false,
  });
  const row: SalvageRow = {
    ...rest,
    id: ctx.newUuidV4().toString(),
    shipId: "",
    deckId: "",
    cellX: BigInt(cellX),
    cellY: BigInt(cellY),
    containerId,
    expiresMicros: ctx.timestamp.microsSinceUnixEpoch + ttlMicros,
    revision: 1n,
  };
  ctx.db.salvageContainer.insert(row);
  registerSalvageExpiry(ctx, row.id, row.expiresMicros);
  return row;
}

/** New goods in a pile. */
function insertGoods(
  ctx: Context,
  defs: ReturnType<typeof itemDefinitions> | undefined,
  containerId: string,
  goods: { itemId: string; quantity: number; grade?: number },
  slot: { x: number; y: number; rotated: boolean },
) {
  const itemId = ctx.newUuidV4().toString();
  const definitionId = goods.itemId;
  if (ctx.db.inventoryItemPin && defs?.find({ id: "", definitionId })) {
    const pin = defs.pin({ id: itemId, definitionId });
    ctx.db.inventoryItemPin.insert({
      itemId,
      definitionId,
      itemRevision: pin.itemRevision,
      weaponRevision: pin.weaponRevision,
      source: "salvage",
      pinnedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  }
  ctx.db.inventoryItem.insert({
    id: itemId,
    characterId: "",
    definitionId,
    containerId,
    equipmentSlot: "",
    x: slot.x,
    y: slot.y,
    rotated: slot.rotated,
    quantity: goods.quantity,
    grade: goods.grade ?? 1,
  });
  if (ctx.db.inventoryItemMembership)
    ctx.db.inventoryItemMembership.insert({
      itemId,
      revision: 1n,
      containerId,
      rootContainerId: containerId,
      rootCharacterId: "",
    });
  return itemId;
}

/** Scrap joins a pile this near instead of making another. */
const SAME_PLACE_M = 6;

/**
 * Lays scrap in space (#981): on the pile that is already there, of a wreck too, or on a new one.
 * Writes at most `maxRows` items and returns what is still to come. What does not fit in a full
 * pile is lost, and so is a material that cannot be carried as an item yet.
 */
export function layScrap(
  ctx: Context,
  from: {
    sourceId: string;
    sourceName: string;
    systemId: string;
    x: number;
    y: number;
    theme: string;
    debris: string;
  },
  bill: Readonly<Bill>,
  maxRows: number,
): { rest: Bill; rows: number } {
  const defs = itemDefinitions(ctx);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const goods = Object.entries(bill).flatMap(([definitionId, units]) => {
    const def = defs.find({ id: "", definitionId });
    return def && units > 0 ? [{ definitionId, units, def }] : [];
  });
  if (!goods.length) return { rest: {}, rows: 0 };

  let pile: SalvageRow | undefined;
  let nearest = SAME_PLACE_M;
  for (const row of ctx.db.salvageContainer.by_system.filter(from.systemId)) {
    const apart = Math.hypot(row.x - from.x, row.y - from.y);
    if (
      row.id.startsWith("load:") ||
      row.shipId ||
      row.kind === "corpse" ||
      row.expiresMicros <= now
    )
      continue;
    if (apart <= nearest) [pile, nearest] = [row, apart];
  }
  const ttlMicros = SALVAGE_LIMITS.scrapTtlMicros;
  if (pile) {
    const expiresMicros =
      pile.expiresMicros > now + ttlMicros
        ? pile.expiresMicros
        : now + ttlMicros;
    const debris = writeDebris(
      addDebris(readDebris(pile.debris), readDebris(from.debris)),
    );
    pile = { ...pile, expiresMicros, debris, revision: pile.revision + 1n };
    ctx.db.salvageContainer.id.update(pile);
    registerSalvageExpiry(ctx, pile.id, expiresMicros);
  } else
    pile = newPile(ctx, {
      kind: "scrap",
      sourceId: from.sourceId,
      sourceName: from.sourceName,
      systemId: from.systemId,
      x: from.x,
      y: from.y,
      ttlMicros,
      theme: from.theme,
      debris: from.debris,
    });

  const inside = itemsInContainer(ctx, pile.containerId);
  const occupied = inside.map((item) => {
    const { width: w, height: h } = itemDims(defs, item);
    return { x: item.x, y: item.y, w, h };
  });
  const rest: Bill = {};
  let rows = 0;
  for (const { definitionId, units, def } of goods) {
    const stack = def.maxStack ?? 1;
    let left = units;
    for (const item of inside) {
      if (
        item.definitionId !== definitionId ||
        (item.grade ?? 1) !== 1 ||
        item.characterId
      )
        continue;
      const add = Math.min(left, stack - item.quantity);
      if (add <= 0) continue;
      ctx.db.inventoryItem.id.update({
        ...item,
        quantity: item.quantity + add,
      });
      left -= add;
    }
    while (left > 0 && occupied.length < SALVAGE_LIMITS.maxItemsPerSalvage) {
      if (rows >= maxRows) {
        rest[definitionId] = left;
        break;
      }
      const slot = findGridSlot(
        SALVAGE_GRID_WIDTH,
        SALVAGE_GRID_HEIGHT,
        occupied,
        def.width,
        def.height,
      );
      if (!slot) break;
      const quantity = Math.min(left, stack);
      insertGoods(
        ctx,
        defs,
        pile.containerId,
        { itemId: definitionId, quantity },
        slot,
      );
      occupied.push({
        x: slot.x,
        y: slot.y,
        w: slot.rotated ? def.height : def.width,
        h: slot.rotated ? def.width : def.height,
      });
      left -= quantity;
      rows++;
    }
  }
  return { rest, rows };
}

/**
 * Spawn a TTL-bounded ship wreck salvage container in space, idempotent per active ship
 * wreck, safely transferring unowned ship cargo items (preserving exact item UUIDs) and
 * authoritatively rolling any configured `LOOT_TABLE_KIND` entries on the server using a
 * server-derived seed.
 */
export function spawnShipWreckSalvage(
  ctx: Context,
  shipId: string,
  systemId: string,
  x: number,
  y: number,
  lootTableJson?: string,
  cause?: { readonly causationId: string; readonly actorId?: string },
  /** Item level of what the loot table gives. */
  lootLevel = 1,
  /** Goods that lie in it for certain, before the loot. */
  goods: readonly string[] = [],
): SalvageRow {
  if (!systemId) fail("Ship wreck requires a valid system ID");
  try {
    spatialCell({ x, y });
  } catch {
    fail("Ship wreck coordinates must be finite and within system bounds");
  }

  let parsedLootTable: ReturnType<typeof parseLootTableJson> | undefined;
  if (lootTableJson && lootTableJson.trim().length > 0) {
    try {
      parsedLootTable = parseLootTableJson(lootTableJson);
    } catch (err) {
      fail(err instanceof Error ? err.message : "Invalid loot table JSON");
    }
  }

  const now = ctx.timestamp.microsSinceUnixEpoch;
  if (shipId && ctx.db.salvageContainer.by_system) {
    for (const existing of ctx.db.salvageContainer.by_system.filter(systemId)) {
      if (
        existing.kind === "ship_wreck" &&
        existing.sourceId === shipId &&
        existing.expiresMicros > now
      )
        return existing;
    }
  }

  spillFreight(ctx, shipId, systemId, x, y);
  const ship = shipId ? ctx.db.ship?.id.find(shipId) : undefined;
  const row = newPile(ctx, {
    kind: "ship_wreck",
    sourceId: shipId,
    sourceName: ship?.name ? `${ship.name} Wreck` : "Ship Wreck",
    systemId,
    x,
    y,
    ttlMicros: SALVAGE_LIMITS.shipWreckTtlMicros,
    ...wreckOf(ctx, shipId),
  });
  const { id: salvageId, containerId } = row;

  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
  const occupied: { x: number; y: number; w: number; h: number }[] = [];
  let placedItems = 0;

  // Safely transfer unowned ship cargo items into the wreck, preserving exact item UUIDs.
  if (shipId && ctx.db.shipCargoContainer?.by_ship && ctx.db.inventoryItem) {
    cargoTransfer: for (const crate of ctx.db.shipCargoContainer.by_ship.filter(
      shipId,
    )) {
      // Not aboard: it lands at the station.
      if (crateInStationBeam(ctx.db, crate.id)) continue;
      const crateItems = itemsInContainer(ctx, crate.id);
      for (const item of crateItems) {
        if (placedItems >= SALVAGE_LIMITS.maxItemsPerSalvage)
          break cargoTransfer;
        if (item.characterId !== "" || item.equipmentSlot) continue;
        // Nobody else could use it, so it stays in its crate aboard.
        if (holdsBoundItem(ctx, item.id)) continue;
        const def = defs?.find(item);
        const w = def?.width ?? 1;
        const h = def?.height ?? 1;
        const slot = findGridSlot(
          SALVAGE_GRID_WIDTH,
          SALVAGE_GRID_HEIGHT,
          occupied,
          w,
          h,
        );
        if (!slot) break cargoTransfer;
        const moved: ItemRow = {
          ...item,
          characterId: "",
          containerId,
          equipmentSlot: "",
          x: slot.x,
          y: slot.y,
          rotated: slot.rotated,
        };
        ctx.db.inventoryItem.id.update(moved);
        if (ctx.db.objectLifecycle) {
          recordItemMove(
            ctx,
            item,
            moved,
            cause ?? { causationId: `ship-wreck:${shipId}:${salvageId}` },
          );
        }
        if (ctx.db.inventoryItemMembership) {
          const mem = ctx.db.inventoryItemMembership.itemId.find(item.id);
          if (mem) {
            ctx.db.inventoryItemMembership.itemId.update({
              ...mem,
              containerId,
              rootContainerId: containerId,
              rootCharacterId: "",
              revision: mem.revision + 1n,
            });
          } else {
            ctx.db.inventoryItemMembership.insert({
              itemId: item.id,
              revision: 1n,
              containerId,
              rootContainerId: containerId,
              rootCharacterId: "",
            });
          }
        }
        occupied.push({
          x: slot.x,
          y: slot.y,
          w: slot.rotated ? h : w,
          h: slot.rotated ? w : h,
        });
        placedItems++;
      }
    }
  }

  for (const itemId of goods) {
    const def = defs?.find({ id: "", definitionId: itemId }),
      [w, h] = [def?.width ?? 1, def?.height ?? 1],
      slot = findGridSlot(
        SALVAGE_GRID_WIDTH,
        SALVAGE_GRID_HEIGHT,
        occupied,
        w,
        h,
      );
    if (!slot) continue;
    insertGoods(ctx, defs, containerId, { itemId, quantity: 1 }, slot);
    occupied.push({
      ...{ x: slot.x, y: slot.y },
      ...(slot.rotated ? { w: h, h: w } : { w, h }),
    });
    placedItems++;
  }

  if (parsedLootTable && placedItems < SALVAGE_LIMITS.maxItemsPerSalvage) {
    const serverSeed = lootSeed(ctx.db, `${salvageId}:${shipId}:${now}`);
    const rolled = rollLootTable(serverSeed, parsedLootTable, {
      maxItems: SALVAGE_LIMITS.maxItemsPerSalvage - placedItems,
    });

    for (const original of rolled) {
      if (placedItems >= SALVAGE_LIMITS.maxItemsPerSalvage) break;
      const pirate =
        parsedLootTable.name === "warship" &&
        ctx.db.pirateShip?.shipId.find(shipId);
      const base = pirate
        ? ctx.db.pirateBase.id.find(pirate.baseId)
        : undefined;
      const theme = base && shipPrefabBinding(ctx.db, shipId)?.doc.theme;
      const gear =
        base && theme
          ? factionGear(theme, lootLevel, base.gearMisses, serverSeed)
          : undefined;
      const drop = gear?.itemId
        ? { ...original, itemId: gear.itemId }
        : original;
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
      const itemId = insertGoods(ctx, defs, containerId, drop, slot);
      createRoll(ctx, {
        itemId,
        definitionId: drop.itemId,
        level: gear?.level ?? lootLevel,
        quality: gear?.quality,
        source: "found",
        event: `wreck:${salvageId}:${placedItems}`,
        characterId: cause?.actorId,
      });
      if (base && gear && gear.misses !== base.gearMisses)
        ctx.db.pirateBase.id.update({ ...base, gearMisses: gear.misses });
      occupied.push({
        x: slot.x,
        y: slot.y,
        w: slot.rotated ? h : w,
        h: slot.rotated ? w : h,
      });
      placedItems++;
    }
  }

  return row;
}

/**
 * Spawn a deck-local salvage container holding dropped cargo materials (e.g. a
 * destroyed production machine, #700). Lootable via `lootSalvageItem` on both
 * ship and station decks.
 */
export function spawnDeckSalvageGoods(
  ctx: Context,
  input: {
    shipId: string;
    deckId: string;
    x: number;
    y: number;
    sourceId: string;
    sourceName: string;
    goods: Record<string, number>;
    cause?: { readonly causationId: string; readonly actorId?: string };
  },
): SalvageRow | undefined {
  const defs = itemDefinitions(ctx);
  const entries = Object.entries(input.goods).filter(
    ([id, n]) =>
      Number.isSafeInteger(n) &&
      n > 0 &&
      !!defs.find({ id: "", definitionId: stockId(id) }),
  );
  if (!entries.length) return undefined;

  const now = ctx.timestamp.microsSinceUnixEpoch;
  const salvageId = ctx.newUuidV4().toString();
  const containerId = ctx.newUuidV4().toString();
  const systemId = input.shipId
    ? (shipMotionOf(ctx.db, input.shipId)?.systemId ?? "")
    : "";
  const container = {
    id: containerId,
    characterId: "",
    parentItemId: "",
    kind: "grid",
    name: input.sourceName,
    width: SALVAGE_GRID_WIDTH,
    height: SALVAGE_GRID_HEIGHT,
    maxMassKg: WRECK_MAX_MASS_KG,
    capacityLitres: 0,
    amountLitres: 0,
    liquidType: "",
    shipId: input.shipId,
    localX: input.x,
    localY: input.y,
    carried: false,
  };
  ctx.db.inventoryContainer.insert(container);

  const occupied: { x: number; y: number; w: number; h: number }[] = [];
  let inserted = 0;
  for (const [key, total] of entries) {
    const definitionId = stockId(key);
    const def = defs.find({ id: "", definitionId });
    if (!def) continue;
    const stackLimit = Math.max(1, def.maxStack ?? 1);
    const w = def.width ?? 1;
    const h = def.height ?? 1;
    let left = total;
    while (left > 0 && inserted < SALVAGE_LIMITS.maxItemsPerSalvage) {
      const quantity = Math.min(left, stackLimit);
      const slot = findGridSlot(
        SALVAGE_GRID_WIDTH,
        SALVAGE_GRID_HEIGHT,
        occupied,
        w,
        h,
      );
      if (!slot) break;
      const itemId = ctx.newUuidV4().toString();
      if (ctx.db.inventoryItemPin) {
        const pin = defs.pin({ id: itemId, definitionId });
        ctx.db.inventoryItemPin.insert({
          itemId,
          definitionId,
          itemRevision: pin.itemRevision,
          weaponRevision: pin.weaponRevision,
          source: "salvage",
          pinnedMicros: now,
        });
      }
      ctx.db.inventoryItem.insert({
        grade: stockGrade(key),
        id: itemId,
        characterId: "",
        definitionId,
        containerId,
        x: slot.x,
        y: slot.y,
        rotated: slot.rotated,
        quantity,
        equipmentSlot: "",
      });
      occupied.push({
        x: slot.x,
        y: slot.y,
        w: slot.rotated ? h : w,
        h: slot.rotated ? w : h,
      });
      inserted++;
      left -= quantity;
    }
  }
  if (!inserted) {
    ctx.db.inventoryContainer.id.delete(containerId);
    return undefined;
  }

  const row: SalvageRow = {
    id: salvageId,
    kind: "machine_wreck",
    sourceId: input.sourceId,
    sourceName: input.sourceName,
    systemId,
    shipId: input.shipId,
    deckId: input.deckId,
    x: input.x,
    y: input.y,
    cellX: 0n,
    cellY: 0n,
    containerId,
    expiresMicros: now + SALVAGE_LIMITS.shipWreckTtlMicros,
    revision: 1n,
    theme: "",
    debris: "",
  };
  ctx.db.salvageContainer.insert(row);
  registerSalvageExpiry(ctx, row.id, row.expiresMicros);
  return row;
}

interface Stowing {
  dest: ContainerRow;
  /** Of a pack; empty for the hold of a ship. */
  ownerId: string;
  carried: boolean;
}
const OVERWEIGHT = "Target container mass limit exceeded";
type Room =
  | { refusal: string; placement?: never }
  | { refusal?: never; placement: { x: number; y: number; rotated: boolean } };
/** Where this item would lie in a container, or why it does not fit. */
function roomFor(
  ctx: Context,
  item: ItemRow,
  { dest, ownerId, carried }: Stowing,
  destItems = itemsInContainer(ctx, dest.id),
): Room {
  const cargoRow = ctx.db.shipCargoContainer?.id.find(dest.id);
  const defs = ctx.db.contentDefinition ? itemDefinitions(ctx) : undefined;
  const def = defs?.find(item);
  const itemW = def?.width ?? 1;
  const itemH = def?.height ?? 1;
  const nested = itemNestedContentsMassKg(ctx, item.id);
  if (!nested.ok) return { refusal: nested.reason };
  const itemMassKg = (def?.massKg ?? 1) * (item.quantity ?? 1) + nested.massKg;

  const destMassBefore = containerMassKg(ctx, defs, dest.id, destItems);
  if (destMassBefore + itemMassKg > dest.maxMassKg + 1e-8)
    return { refusal: OVERWEIGHT };

  if (carried) {
    const carriedBefore = carriedMassKg(ctx, defs, ownerId);
    if (carriedBefore + itemMassKg > carryLimitOf(ctx.db, ownerId) + 1e-8)
      return { refusal: "Character carry weight limit exceeded" };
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
        return { refusal: "Target cargo container slot capacity reached" };
    }
  }

  const policyRow = ctx.db.inventoryContainerSlotPolicy?.containerId.find(
    dest.id,
  );
  if (policyRow) {
    const policy = parseContainerSlotPolicy(policyRow.policyJson, dest);
    if (!policy)
      return {
        refusal: "slot-policy-invalid: Target container slot policy is invalid",
      };
    if ((item.quantity ?? 1) > policy.maxQuantityPerSlot)
      return {
        refusal: `slot-capacity: Item stack (${item.quantity ?? 1}) exceeds slot limit (${policy.maxQuantityPerSlot})`,
      };
    if (!def) return { refusal: "slot-incompatible: Unknown item definition" };
    const nestedItem = hasChildren(ctx, item);
    const planned = planSlotPolicyStock(
      { width: dest.width, height: dest.height },
      nestedItem
        ? {
            ...policy,
            slots: policy.slots.map((slot) =>
              checkDefinitionCompatibleWithSlot(policy, slot, def, true).ok
                ? slot
                : { ...slot, takeOnly: true },
            ),
          }
        : policy,
      destItems,
      [def],
      (existingItem) => defs?.find(existingItem),
    );
    if (!planned.ok) return { refusal: `${planned.code}: ${planned.message}` };
    const slot = planned.placements[0];
    if (!slot) return { refusal: "No room in target container" };
    return { placement: { x: slot.x, y: slot.y, rotated: slot.rotated } };
  }

  // A dense ammunition stack can only travel intact to another dry grid.
  // Bulk salvage (including throw-line loads) keeps its existing rules.
  if (
    def &&
    (item.quantity ?? 1) > (def.maxStack ?? 1) &&
    SHIP_AMMO_DEFINITIONS.some((round) => round.id === def.id) &&
    (!cargoRow ||
      cargoContainerSpec(cargoRow.sizeClass)?.freightKind !== "dry" ||
      (item.quantity ?? 1) > cargoStackLimit(def))
  )
    return { refusal: "Item stack exceeds the destination limit" };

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
  if (!placement) return { refusal: "No room in target container" };
  return { placement };
}

/** The contents of a container changed: its revisions, and the weight of the ship it is in. */
function crateChanged(ctx: Context, containerId: string, shipId: string) {
  const crate = ctx.db.shipCargoContainer?.id.find(containerId);
  if (crate)
    ctx.db.shipCargoContainer.id.update({
      ...crate,
      revision: crate.revision + 1n,
      updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  const scope = ctx.db.inventoryContainerScope?.containerId.find(containerId);
  if (scope)
    ctx.db.inventoryContainerScope.containerId.update({
      ...scope,
      revision: scope.revision + 1n,
    });
  if (shipId && ctx.db.constructionFlightBinding)
    markShipFlightDirty(ctx, shipId);
}

/** Goods go from a pile into a container, whoever carries them: by hand, in a beam or with a
 * drone. Room, weight and the records are the same for all. Says why, if they do not fit. */
function stow(
  ctx: Context,
  salvage: SalvageRow,
  item: ItemRow,
  to: Stowing & { shipId: string; cause: LifecycleCause },
):
  | { refusal: string; revision?: never }
  | { refusal?: never; revision: bigint } {
  const { dest, ownerId, carried, shipId, cause } = to;
  const { placement, refusal } = roomFor(ctx, item, to);
  if (refusal !== undefined) return { refusal };

  // Atomic commit preserving exact item UUID.
  const moved: ItemRow = {
    ...item,
    characterId: ownerId,
    containerId: dest.id,
    equipmentSlot: "",
    x: placement.x,
    y: placement.y,
    rotated: placement.rotated,
  };
  ctx.db.inventoryItem.id.update(moved);
  if (carried) bindPickedUp(ctx, ownerId, item.id);

  if (ctx.db.objectLifecycle) recordItemMove(ctx, item, moved, cause);

  const destScope = ctx.db.inventoryContainerScope?.containerId.find(dest.id);
  const destRootId = destScope?.rootContainerId ?? dest.id;
  if (ctx.db.inventoryItemMembership) {
    const mem = ctx.db.inventoryItemMembership.itemId.find(item.id);
    if (mem) {
      ctx.db.inventoryItemMembership.itemId.update({
        ...mem,
        containerId: dest.id,
        rootContainerId: destRootId,
        rootCharacterId: ownerId,
        revision: mem.revision + 1n,
      });
    } else {
      ctx.db.inventoryItemMembership.insert({
        itemId: item.id,
        revision: 1n,
        containerId: dest.id,
        rootContainerId: destRootId,
        rootCharacterId: ownerId,
      });
    }
  }
  // Re-root any nested containers carried inside this item so their contents
  // remain reachable inside the destination container.
  if (ctx.db.inventoryContainer?.by_parent_item) {
    const queue: { parentItemId: string; depth: number }[] = [
      { parentItemId: item.id, depth: 0 },
    ];
    while (queue.length) {
      const next = queue.shift()!;
      if (next.depth >= MAX_NESTING_DEPTH) continue;
      for (const child of [
        ...ctx.db.inventoryContainer.by_parent_item.filter(next.parentItemId),
      ]) {
        ctx.db.inventoryContainer.id.update({
          ...child,
          characterId: ownerId,
          shipId: dest.shipId,
          localX: dest.localX,
          localY: dest.localY,
        });
        const policy = ctx.db.inventoryContainerSlotPolicy?.containerId.find(
          child.id,
        );
        if (policy && policy.instanceId !== dest.shipId)
          ctx.db.inventoryContainerSlotPolicy.containerId.update({
            ...policy,
            instanceId: dest.shipId,
            revision: policy.revision + 1n,
          });
        if (destScope && ctx.db.inventoryContainerScope) {
          const prevScope = ctx.db.inventoryContainerScope.containerId.find(
            child.id,
          );
          const nextScope = {
            ...destScope,
            containerId: child.id,
            revision: prevScope ? prevScope.revision + 1n : 1n,
            rootContainerId: destRootId,
          };
          if (prevScope)
            ctx.db.inventoryContainerScope.containerId.update(nextScope);
          else ctx.db.inventoryContainerScope.insert(nextScope);
        }
        for (const nested of itemsInContainer(ctx, child.id)) {
          if (nested.characterId !== ownerId)
            ctx.db.inventoryItem.id.update({
              ...nested,
              characterId: ownerId,
            });
          if (ctx.db.inventoryItemMembership) {
            const nestedMem = ctx.db.inventoryItemMembership.itemId.find(
              nested.id,
            );
            if (nestedMem) {
              ctx.db.inventoryItemMembership.itemId.update({
                ...nestedMem,
                containerId: child.id,
                rootContainerId: destRootId,
                rootCharacterId: ownerId,
                revision: nestedMem.revision + 1n,
              });
            } else {
              ctx.db.inventoryItemMembership.insert({
                itemId: nested.id,
                revision: 1n,
                containerId: child.id,
                rootContainerId: destRootId,
                rootCharacterId: ownerId,
              });
            }
          }
          queue.push({ parentItemId: nested.id, depth: next.depth + 1 });
        }
      }
    }
  }

  const nextSalvageRevision = salvage.revision + 1n;
  ctx.db.salvageContainer.id.update({
    ...salvage,
    revision: nextSalvageRevision,
  });

  crateChanged(ctx, dest.id, shipId);
  if (ownerId && ctx.db.inventoryState) {
    const state = ctx.db.inventoryState.characterId.find(ownerId);
    if (state)
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
  }

  if (ownerId && ctx.db.constructionFlightBinding)
    markCharacterFlightDirty(ctx, ownerId);
  return { revision: nextSalvageRevision };
}

/** The crates on the cargo grid of a ship that take loose goods (#1241). */
function holdGroups(ctx: Pick<Context, "db">, shipId: string) {
  const binding =
    ctx.db.constructionInstance && shipPrefabBinding(ctx.db, shipId);
  const bays = binding
    ? prefabCargoGrids(binding.doc, 0).filter((grid) =>
        binding.eva.entries.some(
          (entry) => !entry.airlock && entry.room === grid.room,
        ),
      )
    : [];
  const bay: ContainerRow[] = [],
    remote: ContainerRow[] = [];
  for (const { crate, container } of gridStorageOf(ctx.db, shipId)) {
    const scope = ctx.db.inventoryContainerScope?.containerId.find(crate.id);
    if (
      !isPlayerCargoSizeClass(crate.sizeClass) ||
      cargoContainerSpec(crate.sizeClass)?.freightKind !== "dry" ||
      container.shipId !== shipId ||
      container.parentItemId ||
      (scope &&
        (scope.lifecycle !== "active" ||
          scope.rootContainerId !== crate.id ||
          scope.instanceId !== shipId ||
          scope.deckId !== crate.deckId))
    )
      continue;
    if (
      bays.some(
        ({ rect: [x, y, right, bottom] }) =>
          crate.x >= x && crate.x < right && crate.y >= y && crate.y < bottom,
      )
    )
      bay.push(container);
    else remote.push(container);
  }
  return { bay, remote };
}

export function shipHolds(ctx: Pick<Context, "db">, shipId: string) {
  const { bay, remote } = holdGroups(ctx, shipId);
  return [...bay, ...remote];
}

const hasChildren = (ctx: Pick<Context, "db">, item: ItemRow) =>
  !!ctx.db.inventoryContainer?.by_parent_item
    ?.filter(item.id)
    [Symbol.iterator]()
    .next().value;

/** What tells two stacks of the same goods apart: the revisions they are pinned to, a roll or a
 * mark of its own. Goods like that keep their own cell. */
function plainStack(ctx: Pick<Context, "db">, item: ItemRow, source = false) {
  if (
    item.equipmentSlot ||
    (!source && item.characterId) ||
    hasChildren(ctx, item) ||
    ctx.db.itemBinding?.itemId.find(item.id)
  )
    return undefined;
  if (ctx.db.itemRoll?.itemId.find(item.id) || isTestCopy(ctx, item.id))
    return undefined;
  const pin = ctx.db.inventoryItemPin?.itemId.find(item.id);
  return `${item.definitionId}:${item.grade ?? 1}:${pin?.itemRevision ?? ""}:${pin?.weaponRevision ?? ""}`;
}
/** How much of an item joins the open stacks of a container, and which. */
function openStacks(
  ctx: Pick<Context, "db">,
  item: ItemRow,
  dest: ContainerRow,
  contents?: ItemRow[],
): { stack: ItemRow; units: number }[] {
  if (!ctx.db.contentDefinition) return [];
  const defs = itemDefinitions(ctx),
    def = defs.find(item),
    kind =
      def && (def.maxStack ?? 1) > 1 ? plainStack(ctx, item, true) : undefined;
  if (!def || !kind) return [];
  let most = def.maxStack ?? 1;
  const row = ctx.db.inventoryContainerSlotPolicy?.containerId.find(dest.id);
  const policy = row && parseContainerSlotPolicy(row.policyJson, dest);
  if (row && !policy) return [];
  if (policy) most = Math.min(most, policy.maxQuantityPerSlot);
  else {
    const crate = ctx.db.shipCargoContainer?.id.find(dest.id);
    if (crate && cargoContainerSpec(crate.sizeClass)?.freightKind === "dry")
      most = cargoStackLimit(def);
  }
  const accepts = (stack: ItemRow) => {
    if (!policy) return true;
    const { width, height } = itemDims(defs, stack);
    const slot = slotForPlacement(policy, stack.x, stack.y, width, height);
    return (
      slot &&
      !slot.takeOnly &&
      checkDefinitionCompatibleWithSlot(policy, slot, def).ok
    );
  };
  const rows = contents ?? itemsInContainer(ctx, dest.id);
  const open = rows.filter(
    (stack) =>
      stack.definitionId === item.definitionId &&
      (stack.quantity ?? 1) < most &&
      plainStack(ctx, stack) === kind &&
      accepts(stack),
  );
  if (!open.length) return [];
  let left = item.quantity ?? 1;
  if (def.massKg > 0)
    left = Math.min(
      left,
      Math.floor(
        (dest.maxMassKg - containerMassKg(ctx, defs, dest.id, rows) + 1e-8) /
          def.massKg,
      ),
    );
  const joins = [];
  for (const stack of open) {
    if (left <= 0) break;
    const units = Math.min(left, most - (stack.quantity ?? 1));
    joins.push({ stack, units });
    left -= units;
  }
  return joins;
}
/** Goods fill the open stacks of a crate before they take a cell of their own (#1241). Returns
 * what is left of the item, `undefined` when all of it went in. */
function fillStacks(
  ctx: Context,
  salvageId: string,
  item: ItemRow,
  dest: ContainerRow,
  shipId: string,
  cause: LifecycleCause,
  transfers?: CollectPileTransfer[],
): ItemRow | undefined {
  const joins = openStacks(ctx, item, dest);
  if (!joins.length) return item;
  const pins = ctx.db.inventoryItemPin,
    source = pins?.itemId.find(item.id)?.source;
  let left = item.quantity ?? 1;
  const tell = (
    { id, definitionId, containerId }: ItemRow,
    kind: "object.updated" | "object.destroyed",
    facts: Record<string, string | number>,
  ) => {
    if (!ctx.db.objectLifecycle) return;
    const ref = {
      objectId: id,
      objectKind: "item" as const,
      definitionRef: definitionId,
      frameId: containerId,
    };
    recordLifecycleEvent(ctx, ref, kind, cause, facts);
  };
  for (const { stack, units } of joins) {
    const quantity = (stack.quantity ?? 1) + units;
    left -= units;
    ctx.db.inventoryItem.id.update({ ...stack, quantity });
    transfers?.push({
      itemId: stack.id,
      definitionId: item.definitionId,
      units,
      grade: item.grade ?? 1,
      containerId: dest.id,
      stacked: true,
    });
    const member = ctx.db.inventoryItemMembership?.itemId.find(stack.id);
    if (member)
      ctx.db.inventoryItemMembership.itemId.update({
        ...member,
        revision: member.revision + 1n,
      });
    // As when stacks are put together by hand: one crafted part makes the stack crafted.
    const pin = pins?.itemId.find(stack.id);
    if (pin && source === CRAFTED_ITEM_SOURCE && pin.source !== source)
      pins.itemId.update({ ...pin, source });
    tell(stack, "object.updated", {
      quantity,
      mergedFrom: item.id,
      added: units,
    });
  }
  const rest = left > 0 ? { ...item, quantity: left } : undefined;
  if (rest) {
    ctx.db.inventoryItem.id.update(rest);
    const member = ctx.db.inventoryItemMembership?.itemId.find(rest.id);
    if (member)
      ctx.db.inventoryItemMembership.itemId.update({
        ...member,
        revision: member.revision + 1n,
      });
    tell(item, "object.updated", { quantity: left });
  } else {
    ctx.db.inventoryItem.id.delete(item.id);
    ctx.db.inventoryItemMembership?.itemId.delete(item.id);
    pins?.itemId.delete(item.id);
    tell(item, "object.destroyed", {
      reason: "merged",
      mergedInto: joins[joins.length - 1].stack.id,
    });
  }
  const pile = ctx.db.salvageContainer.id.find(salvageId)!;
  ctx.db.salvageContainer.id.update({ ...pile, revision: pile.revision + 1n });
  crateChanged(ctx, dest.id, shipId);
  return rest;
}

/** Reserve complete parcels in memory, in landing order. A virtual crate
 * uses the same weight, shape, stack and slot rules as the final move. */
export function parcelCrates(ctx: Context, shipId: string, incoming?: string) {
  const queue = [...ctx.db.salvageIntake.by_ship.filter(shipId)]
    .filter((r) => r.salvageId.startsWith("floor:"))
    .sort(
      (a, b) =>
        Number(a.startMicros - b.startMicros) ||
        a.salvageId.localeCompare(b.salvageId),
    )
    .map((r) => r.salvageId);
  if (incoming) queue.push(incoming);
  const planned = new Map<string, string>();
  const { bay, remote } = holdGroups(ctx, shipId);
  const holds = [...bay, ...remote].map((dest) => ({
    local: bay.includes(dest),
    dest,
    rows: itemsInContainer(ctx, dest.id),
  }));
  for (const id of queue) {
    const pile = ctx.db.salvageContainer.id.find(id);
    if (!pile) continue;
    const [item] = itemsInContainer(ctx, pile.containerId);
    if (!item || item.characterId || holdsBoundItem(ctx, item.id)) continue;
    if (id === incoming && planned.size < queue.length - 1) break;
    const options = holds.map((hold) => ({
      hold,
      joins: openStacks(ctx, item, hold.dest, hold.rows),
    }));
    for (const { hold, joins } of options.sort(
      (a, b) =>
        Number(b.hold.local) - Number(a.hold.local) ||
        Number(!!b.joins.length) - Number(!!a.joins.length),
    )) {
      const { dest } = hold;
      const rows = hold.rows.slice();
      let quantity = item.quantity;
      for (const { stack, units } of joins) {
        rows[rows.indexOf(stack)] = {
          ...stack,
          quantity: stack.quantity + units,
        };
        quantity -= units;
      }
      if (quantity) {
        const rest = { ...item, quantity, containerId: dest.id };
        const { placement } = roomFor(
          ctx,
          rest,
          { dest, ownerId: "", carried: false },
          rows,
        );
        if (!placement) {
          // A partial local handoff leaves the original marker outside.
          // Never stage an incomplete parcel or spend reserved floor space.
          if (
            id === incoming &&
            hold.local &&
            joins.length &&
            queue.length === 1
          ) {
            planned.set(id, dest.id);
            break;
          }
          continue;
        }
        rows.push({ ...rest, ...placement });
      }
      planned.set(id, dest.id);
      hold.rows = rows;
      break;
    }
  }
  return planned;
}

/** A dropped item still belongs to its former carrier until handoff.
 * Only the one item of this floating ground wrapper may leave that inventory. */
function collectible(ctx: Context, pile: SalvageRow, item: ItemRow) {
  if (holdsBoundItem(ctx, item.id) || item.equipmentSlot) return false;
  if (!pile.id.startsWith("load:item:")) return !item.characterId;
  if (pile.shipId || isTestCopy(ctx, item.id)) return false;
  const root = ctx.db.inventoryContainer.id.find(pile.containerId);
  const binding = ctx.db.storageBinding.containerId.find(pile.containerId);
  const member = ctx.db.inventoryItemMembership.itemId.find(item.id);
  const scope = ctx.db.inventoryContainerScope.containerId.find(
    pile.containerId,
  );
  return (
    (!scope ||
      (scope.rootContainerId === pile.containerId &&
        scope.rootCharacterId === item.characterId &&
        scope.rootKind !== "instance")) &&
    !!root &&
    !root.shipId &&
    !root.carried &&
    !root.parentItemId &&
    root.characterId === item.characterId &&
    binding?.characterId === item.characterId &&
    binding.placementId.startsWith("ground:") &&
    (!member ||
      (member.rootContainerId === root.id &&
        member.containerId === root.id &&
        member.rootCharacterId === item.characterId)) &&
    !crateInStationBeam(ctx.db, root.id) &&
    !ctx.db.shipCargoContainer.id.find(root.id) &&
    itemsInContainer(ctx, root.id).length === 1
  );
}

/** Mirror collectPile's stack-first order to aim at the first receiving crate.
 * Arrival still rechecks placement, capacity and the pile inside collectPile. */
export function receivingCrate(
  ctx: Context,
  shipId: string,
  salvageId: string,
) {
  const pile = ctx.db.salvageContainer.id.find(salvageId);
  if (!pile) return;
  const { bay, remote } = holdGroups(ctx, shipId);
  const items = itemsInContainer(ctx, pile.containerId).filter((item) =>
    collectible(ctx, pile, item),
  );
  for (const holds of [bay, remote]) {
    for (const item of items) {
      const dest =
        holds.find((d) => openStacks(ctx, item, d).length) ??
        holds.find(
          (d) =>
            roomFor(ctx, item, { dest: d, ownerId: "", carried: false })
              .placement,
        );
      if (dest) return ctx.db.shipCargoContainer.id.find(dest.id);
    }
  }
}

/** Accept even a partial stack. An ammunition rack can still take rounds from a wreck. */
export function holdRefusal(ctx: Context, pile: SalvageRow, shipId: string) {
  if (pile.id.startsWith("load:crate:")) {
    if (crateBindings(ctx, pile.containerId).length)
      return "Only the owner can catch this crate by hand";
    return freightPlace(ctx, shipId, pile.containerId)
      ? undefined
      : HOLD_REFUSAL.space;
  }
  const holds = shipHolds(ctx, shipId);
  if (!holds.length) return HOLD_REFUSAL.missing;
  const magazines = new Set(
    holds.filter(
      ({ id }) =>
        ctx.db.inventoryContainerSlotPolicy?.containerId.find(id)
          ?.fixtureKind === AMMO_MAGAZINE_KIND,
    ),
  );
  if (pile.kind === "ore_chunk" && magazines.size === holds.length)
    return HOLD_REFUSAL.ammo;
  let heavy = false;
  for (const item of itemsInContainer(ctx, pile.containerId)) {
    if (!collectible(ctx, pile, item)) continue;
    for (const dest of holds) {
      if (pile.kind === "ore_chunk" && magazines.has(dest)) continue;
      const room = roomFor(ctx, item, { dest, ownerId: "", carried: false });
      if (room.placement || openStacks(ctx, item, dest).length) return;
      if (room.refusal === OVERWEIGHT && !magazines.has(dest)) heavy = true;
    }
  }
  if (magazines.size === holds.length) return HOLD_REFUSAL.ammo;
  return heavy ? HOLD_REFUSAL.weight : HOLD_REFUSAL.space;
}

/** A job counts what comes out of wrecks. Ore cut from a rock floats in the same kind of pile. */
function tookSalvage(
  ctx: Context,
  characterId: string,
  pile: SalvageRow,
  count = 1,
) {
  if (pile.kind !== "ore_chunk") questDeed(ctx, characterId, "salvage", count);
}

export interface CollectPileTransfer {
  readonly itemId: string;
  readonly definitionId: string;
  readonly units: number;
  readonly grade: number;
  readonly containerId: string;
  readonly stacked: boolean;
}

export interface CollectPileLanded {
  readonly kind: "crate" | "item";
  readonly containerId: string;
  readonly label: string;
  readonly itemCount: number;
  readonly besideContainerId?: string;
}

export interface CollectPileDetailedResult {
  readonly moved: number;
  readonly done: boolean;
  readonly transfers: readonly CollectPileTransfer[];
  readonly landed?: CollectPileLanded;
  readonly remainingItems: number;
}

/**
 * Detailed variant of `collectPile`: commits the exact same inventory/cargo
 * mutations and also returns authoritative per-item and landed-load transfer
 * records so callers can emit truthful private receipts (#3174).
 */
export function collectPileDetailed(
  ctx: Context,
  salvageId: string,
  shipId: string,
  cause: LifecycleCause,
  maxItems: number,
  crateId?: string,
): CollectPileDetailedResult {
  const pile = ctx.db.salvageContainer.id.find(salvageId);
  if (!pile) return { moved: 0, done: true, transfers: [], remainingItems: 0 };
  if (pile.id.startsWith("load:crate:")) {
    if (maxItems <= 0)
      return { moved: 0, done: false, transfers: [], remainingItems: 1 };
    const crate = ctx.db.shipCargoContainer.id.find(pile.containerId);
    if (
      !crate ||
      (crateId && crateId !== crate.id) ||
      !landFreight(ctx, shipId, crate.id)
    )
      return { moved: 0, done: true, transfers: [], remainingItems: 1 };
    unregisterSalvageExpiry(ctx, salvageId);
    ctx.db.salvageContainer.id.delete(salvageId);
    return {
      moved: 1,
      done: true,
      transfers: [],
      remainingItems: 0,
      landed: {
        kind: "crate",
        containerId: crate.id,
        label: crate.label || pile.sourceName || "Crate",
        itemCount: itemsInContainer(ctx, crate.id).length,
      },
    };
  }
  const holds = shipHolds(ctx, shipId).filter(
    (d) => !crateId || d.id === crateId,
  );
  const wrapper =
    pile.id.startsWith("load:item:") &&
    ctx.db.storageBinding.containerId.find(pile.containerId);
  const shortcuts = wrapper
    ? [
        ...ctx.db.inventoryHotbar.by_character.filter(wrapper.characterId),
      ].filter(
        (slot) =>
          slot.itemId &&
          ctx.db.inventoryItemMembership.itemId.find(slot.itemId)
            ?.rootContainerId === pile.containerId,
      )
    : [];
  let moved = 0;
  const transfers: CollectPileTransfer[] = [];
  for (const item of itemsInContainer(ctx, pile.containerId)) {
    if (!collectible(ctx, pile, item)) continue;
    if (moved >= maxItems) {
      if (cause.actorId) tookSalvage(ctx, cause.actorId, pile, moved);
      return {
        moved,
        done: false,
        transfers,
        remainingItems: itemsInContainer(ctx, pile.containerId).length,
      };
    }
    let rest: ItemRow | undefined = item;
    for (const dest of holds)
      rest &&= fillStacks(ctx, salvageId, rest, dest, shipId, cause, transfers);
    if (rest?.quantity !== item.quantity) moved++;
    if (!rest) continue;
    for (const dest of holds) {
      // Every move counts up the revision of the pile.
      const now = ctx.db.salvageContainer.id.find(salvageId)!;
      const to = { dest, ownerId: "", carried: false, shipId, cause };
      if (stow(ctx, now, rest, to).refusal === undefined) {
        transfers.push({
          itemId: rest.id,
          definitionId: rest.definitionId,
          units: rest.quantity ?? 1,
          grade: rest.grade ?? 1,
          containerId: dest.id,
          stacked: false,
        });
        if (rest === item) moved++;
        break;
      }
    }
  }
  if (wrapper && moved) {
    const from = wrapper.characterId;
    const state = ctx.db.inventoryState.characterId.find(from);
    if (state)
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
    const scope = ctx.db.inventoryContainerScope.containerId.find(
      pile.containerId,
    );
    if (itemsInContainer(ctx, pile.containerId).length) {
      if (scope)
        ctx.db.inventoryContainerScope.containerId.update({
          ...scope,
          revision: scope.revision + 1n,
        });
    } else {
      for (const slot of shortcuts)
        ctx.db.inventoryHotbar.id.update({ ...slot, itemId: "" });
      ctx.db.storageBinding.id.delete(wrapper.id);
      if (scope)
        ctx.db.inventoryContainerScope.containerId.delete(pile.containerId);
      ctx.db.inventoryContainer.id.delete(pile.containerId);
      unregisterSalvageExpiry(ctx, salvageId);
      ctx.db.salvageContainer.id.delete(salvageId);
    }
    if (from) markCharacterFlightDirty(ctx, from);
  }
  if (moved && !wrapper && cause.actorId)
    tookSalvage(ctx, cause.actorId, pile, moved);
  return {
    moved,
    done: true,
    transfers,
    remainingItems: itemsInContainer(ctx, pile.containerId).length,
  };
}

/**
 * Takes what fits of a pile into the hold of a ship, at most `maxItems` in one go. It does not ask
 * who does it: the beam of a ship today, a drone when there is one (#981). The caller checks that
 * it may and that it can reach the pile. `done`: nothing more will fit, or nothing is left.
 */
export function collectPile(
  ctx: Context,
  salvageId: string,
  shipId: string,
  cause: LifecycleCause,
  maxItems: number,
  crateId?: string,
): { moved: number; done: boolean } {
  const { moved, done } = collectPileDetailed(
    ctx,
    salvageId,
    shipId,
    cause,
    maxItems,
    crateId,
  );
  return { moved, done };
}

/**
 * Spawn a single floating collectable ore/ice/crystal piece cut from an asteroid rock (#1180).
 * Uses `salvage_container` (`kind: "ore_chunk"`) so tractor beams, salvage drones, EVA beams,
 * and ship-contact pickup all share the exact same inventory/cargo authority.
 */
export function spawnMiningPiece(
  ctx: Context,
  input: {
    rockId: string;
    materialId: string;
    materialName: string;
    units: number;
    grade?: number;
    systemId: string;
    x: number;
    y: number;
    theme: string;
    ttlMicros: bigint;
    /** It joins a lump of the same rock and ore this near, up to so many units in one. */
    gather?: { m: number; units: number };
  },
): SalvageRow | undefined {
  const defs = itemDefinitions(ctx);
  const def = defs.find({ id: "", definitionId: input.materialId });
  if (!def || input.units <= 0) return undefined;
  const { gather } = input;
  if (gather) {
    const { cellX, cellY } = spatialCell(input),
      most = Math.min(gather.units, def.maxStack ?? 1);
    for (const lump of ctx.db.salvageContainer.by_cell.filter([
      input.systemId,
      BigInt(cellX),
      BigInt(cellY),
    ])) {
      if (
        lump.kind !== "ore_chunk" ||
        lump.sourceId !== input.rockId ||
        lump.shipId ||
        lump.expiresMicros <= ctx.timestamp.microsSinceUnixEpoch ||
        Math.hypot(lump.x - input.x, lump.y - input.y) > gather.m
      )
        continue;
      const item = itemsInContainer(ctx, lump.containerId).find(
        ({ definitionId, quantity, grade }) =>
          (grade ?? 1) === (input.grade ?? 1) &&
          definitionId === input.materialId &&
          quantity + input.units <= most,
      );
      if (!item) continue;
      ctx.db.inventoryItem.id.update({
        ...item,
        quantity: item.quantity + input.units,
      });
      const more = { ...lump, revision: lump.revision + 1n };
      ctx.db.salvageContainer.id.update(more);
      return more;
    }
  }
  const pile = newPile(ctx, {
    kind: "ore_chunk",
    sourceId: input.rockId,
    sourceName: input.materialName + gradeMark(input.materialId, input.grade),
    systemId: input.systemId,
    x: input.x,
    y: input.y,
    ttlMicros: input.ttlMicros,
    theme: input.theme,
    debris: "hull:2",
  });
  const stack = def.maxStack ?? 1;
  let left = Math.floor(input.units);
  const occupied: { x: number; y: number; w: number; h: number }[] = [];
  while (left > 0 && occupied.length < SALVAGE_LIMITS.maxItemsPerSalvage) {
    const slot = findGridSlot(
      SALVAGE_GRID_WIDTH,
      SALVAGE_GRID_HEIGHT,
      occupied,
      def.width,
      def.height,
    );
    if (!slot) break;
    const quantity = Math.min(left, stack);
    insertGoods(
      ctx,
      defs,
      pile.containerId,
      { itemId: input.materialId, quantity, grade: input.grade },
      slot,
    );
    occupied.push({
      x: slot.x,
      y: slot.y,
      w: slot.rotated ? def.height : def.width,
      h: slot.rotated ? def.width : def.height,
    });
    left -= quantity;
  }
  return pile;
}

/**
 * Spawn a field `loot-crate` find using the existing loot table + `createRoll` rules
 * (server-only seed, exact level & rarity, unique event key so nothing rolls twice).
 */
export function spawnFieldLootCrate(
  ctx: Context,
  input: {
    rockId: string;
    respawnCount: number;
    systemId: string;
    x: number;
    y: number;
    level: number;
    rarity: ItemQuality;
    table: ReturnType<typeof parseLootTableJson>;
    actorId?: string;
  },
): SalvageRow | undefined {
  if (!input.table || !input.table.entries.length) return undefined;
  const defs = itemDefinitions(ctx);
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const pile = newPile(ctx, {
    kind: "loot_crate",
    sourceId: input.rockId,
    sourceName: "Field loot crate",
    systemId: input.systemId,
    x: input.x,
    y: input.y,
    ttlMicros: SALVAGE_LIMITS.shipWreckTtlMicros,
    // As with ore, the look: a better find lies in a crystal chest, another one in a strongbox.
    theme: input.rarity === "common" ? "industrial" : "crystal",
    debris: "machine:6",
  });
  const serverSeed = lootSeed(
    ctx.db,
    `${pile.id}:${input.rockId}:${input.respawnCount}:${now}`,
  );
  const rolled = rollLootTable(serverSeed, input.table, {
    maxItems: SALVAGE_LIMITS.maxItemsPerSalvage,
  });
  const occupied: { x: number; y: number; w: number; h: number }[] = [];
  let idx = 0;
  for (const drop of rolled) {
    const def = defs.find({ id: "", definitionId: drop.itemId });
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
    const itemId = insertGoods(ctx, defs, pile.containerId, drop, slot);
    createRoll(ctx, {
      itemId,
      definitionId: drop.itemId,
      level: input.level,
      source: "found",
      quality: input.rarity,
      event: `field-find:${input.rockId}:${input.respawnCount}:${idx}`,
      characterId: input.actorId,
    });
    occupied.push({
      x: slot.x,
      y: slot.y,
      w: slot.rotated ? h : w,
      h: slot.rotated ? w : h,
    });
    idx++;
  }
  return pile;
}

/** Crates with the goods of a lost supply ship (#1441), one beside the other round its hull. Goods that
 * find no room in this many crates are lost with it. */
const CARGO_CRATES_MOST = 8;
const CARGO_CRATE_GAP_M = 9;
export function layCargo(
  ctx: Context,
  from: {
    shipId: string;
    name: string;
    /** The colours of the crates. */
    theme: string;
    systemId: string;
    x: number;
    y: number;
    /** From the middle of the ship to the crates. */
    besideM: number;
  },
  goods: readonly {
    definitionId: string;
    quality: string;
    level?: number;
    count: number;
  }[],
) {
  const defs = itemDefinitions(ctx);
  let crates = 0,
    pile: SalvageRow | undefined,
    massLeft = 0,
    occupied: { x: number; y: number; w: number; h: number }[] = [];
  /** A free place in this crate, or in a new one. */
  const spotFor = (w: number, h: number, massKg: number) => {
    for (;;) {
      const slot =
        pile &&
        massKg <= massLeft &&
        occupied.length < SALVAGE_LIMITS.maxItemsPerSalvage
          ? findGridSlot(
              SALVAGE_GRID_WIDTH,
              SALVAGE_GRID_HEIGHT,
              occupied,
              w,
              h,
            )
          : undefined;
      if (slot) return slot;
      if ((pile && !occupied.length) || crates === CARGO_CRATES_MOST) return;
      const a =
        (crates++ - (CARGO_CRATES_MOST - 1) / 2) *
        (CARGO_CRATE_GAP_M / from.besideM);
      pile = newPile(ctx, {
        kind: "loot_crate",
        sourceId: from.shipId,
        sourceName: from.name,
        systemId: from.systemId,
        x: from.x + Math.cos(a) * from.besideM,
        y: from.y + Math.sin(a) * from.besideM,
        ttlMicros: SALVAGE_LIMITS.shipWreckTtlMicros,
        theme: from.theme,
        debris: "machine:6",
      });
      massLeft = WRECK_MAX_MASS_KG;
      occupied = [];
    }
  };
  for (const { definitionId, quality, level, count } of goods) {
    const def = defs.find({ id: "", definitionId });
    if (!def) continue;
    const stack = Math.max(
      1,
      Math.min(
        def.maxStack ?? 1,
        Math.floor(WRECK_MAX_MASS_KG / (def.massKg || 0.01)),
      ),
    );
    for (let left = count; left > 0; left -= stack) {
      const quantity = Math.min(left, stack),
        massKg = quantity * def.massKg,
        slot = spotFor(def.width, def.height, massKg);
      if (!slot || !pile) break;
      const itemId = insertGoods(
        ctx,
        defs,
        pile.containerId,
        { itemId: definitionId, quantity },
        slot,
      );
      createRoll(ctx, {
        ...{ itemId, definitionId, level: level ?? 1, source: "found" },
        quality: quality as ItemQuality,
        event: `freighter:${from.shipId}:${itemId}`,
      });
      massLeft -= massKg;
      occupied.push({
        ...{ x: slot.x, y: slot.y },
        ...(slot.rotated
          ? { w: def.height, h: def.width }
          : { w: def.width, h: def.height }),
      });
    }
  }
}

/** Delete an emptied salvage container immediately (used after contact/beam pickup of ore chunks). */
export function deleteEmptySalvageContainer(
  ctx: Context,
  salvageId: string,
): boolean {
  const row = ctx.db.salvageContainer.id.find(salvageId);
  if (!row || row.id.startsWith("load:")) return false;
  if (itemsInContainer(ctx, row.containerId).length > 0) return false;
  if (ctx.db.inventoryContainerScope?.containerId.find(row.containerId))
    ctx.db.inventoryContainerScope.containerId.delete(row.containerId);
  if (ctx.db.inventoryContainer?.id.find(row.containerId))
    ctx.db.inventoryContainer.id.delete(row.containerId);
  unregisterSalvageExpiry(ctx, row.id);
  ctx.db.salvageContainer.id.delete(row.id);
  return true;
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
  const stored = ctx.db.salvageContainer.id.find(args.salvageId);
  if (!stored) fail("Salvage container not found");
  if (stored.id.startsWith("load:")) fail("Catch the load first");
  const hatch = hatchFreight(ctx.db, stored);
  if (hatch && !spaceObserver(ctx)?.sees(hatch)) fail("Freight out of sight");
  const salvage = hatch ?? stored;
  if (salvage.expiresMicros <= now) fail("Salvage container has expired");
  if (salvage.revision !== args.expectedRevision)
    fail("Salvage container revision conflict");

  const eva = ctx.db.evaBody?.characterId.find(actor.id);
  if (salvage.shipId) {
    if (
      salvage.id.startsWith("floor:") &&
      !mayAboard(ctx, actor.id, salvage.shipId, "cargo", now)
    )
      fail("You may not use the hold of this ship");
    if (eva || actor.shipId !== salvage.shipId)
      fail("Board the ship containing this salvage to loot it");
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    const here = loc?.deckId ?? stationDeckOf(ctx, actor.id);
    if (here && salvage.deckId && here !== salvage.deckId)
      fail("Move onto the salvage deck to loot it");
    const instance = ctx.db.constructionInstance?.id.find(salvage.shipId);
    if (instance) {
      const deckId = loc?.deckId ?? salvage.deckId;
      if (
        !ownedGameShipAccess(ctx, salvage.shipId, deckId, now).readInterior &&
        !acceptedPassengerAccess(ctx, actor.id).readInterior &&
        !acceptedStationVisitorAccess(ctx, actor.id, now).readInterior
      )
        fail("Ship interior access required to loot this salvage");
      const deck =
        deckId && ctx.db.constructionDeck?.id
          ? ctx.db.constructionDeck.id.find(deckId)
          : undefined;
      if (
        deck &&
        deck.instanceId === instance.id &&
        !resolveInteriorVisibility(ctx, actor, instance, deck).isPointVisible(
          salvage.x,
          salvage.y,
        )
      )
        fail("Move where you can see the salvage to loot it");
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

  requireBoundMove(ctx, actor.id, item.id, "");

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
    if (crateSealed(ctx.db, dest.id)) fail(CRATE_SEALED);
    if (eva || actor.shipId !== destShipId)
      fail("Board the target ship to loot into its cargo container");
    const dist = Math.hypot(
      actor.localX - dest.localX,
      actor.localY - dest.localY,
    );
    if (dist > SALVAGE_LIMITS.maxReachAboardM + 1e-6)
      fail("Target ship container is out of reach");
  }

  const { refusal, revision } = stow(ctx, stored, item, {
    dest,
    ownerId: destOwnerId,
    carried: destCarried,
    shipId: destShipId,
    cause: {
      causationId: `salvage-loot:${args.operationId}`,
      actorId: actor.id,
    },
  });
  if (refusal !== undefined) fail(refusal);
  if (salvage.id.startsWith("floor:")) {
    deleteEmptySalvageContainer(ctx, salvage.id);
    ctx.db.salvageIntake.salvageId.delete(salvage.id);
    markShipFlightDirty(ctx, salvage.shipId);
  }
  tookSalvage(ctx, actor.id, salvage);
  writeReceipt(ctx, receipt.key, actor.id, requestJson, revision);
}

/**
 * Scheduled tick step: fairly removes expired salvage containers together with their
 * unowned items, backing containers, and any active tractor beam links targeting them.
 *
 * Uses the indexed due-time schedule (`salvage_expiry_schedule.by_expires`) for O(due)
 * bounded expiry, plus a self-healing bounded fair cursor (`salvage_expiry_cursor`) over
 * `salvage_container` whenever unindexed/legacy rows exist so expired rows beyond row 256
 * are never starved behind unexpired rows.
 */
export function expireSalvageContainers(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  const expired: SalvageRow[] = [];
  const seenIds = new Set<string>();
  const orphanScheduleIds: string[] = [];

  const scheduleAvailable = Boolean(ctx.db.salvageExpirySchedule?.by_expires);
  if (scheduleAvailable) {
    const dueRange = new Range<bigint>(
      { tag: "unbounded" },
      { tag: "included", value: now },
    );
    let scheduleScanned = 0;
    for (const entry of ctx.db.salvageExpirySchedule.by_expires.filter(
      dueRange,
    )) {
      if (++scheduleScanned > MAX_EXPIRE_SCAN) break;
      if (entry.expiresMicros > now) continue;
      const row = ctx.db.salvageContainer.id.find(entry.salvageId);
      if (!row) {
        orphanScheduleIds.push(entry.salvageId);
        if (orphanScheduleIds.length >= MAX_EXPIRE_PER_TICK) break;
        continue;
      }
      if (row.expiresMicros <= now && !seenIds.has(row.id)) {
        seenIds.add(row.id);
        expired.push(row);
        if (expired.length >= MAX_EXPIRE_PER_TICK) break;
      }
    }
    for (const orphanId of orphanScheduleIds)
      unregisterSalvageExpiry(ctx, orphanId);
  }

  const totalSalvage = Number(ctx.db.salvageContainer.count());
  const scheduledCount = scheduleAvailable
    ? Number(ctx.db.salvageExpirySchedule.count())
    : 0;
  const needsCursorSweep =
    totalSalvage > 0 &&
    expired.length < MAX_EXPIRE_PER_TICK &&
    (!scheduleAvailable || scheduledCount < totalSalvage);

  if (needsCursorSweep) {
    const cursorRow = ctx.db.salvageExpiryCursor?.id.find(0);
    let startOffset = Number(cursorRow?.skipCount ?? 0n);
    if (
      !Number.isFinite(startOffset) ||
      startOffset < 0 ||
      startOffset >= totalSalvage
    )
      startOffset = 0;

    let idx = 0;
    let examined = 0;
    let cursorExpired = 0;
    let reachedEnd = true;

    for (const row of ctx.db.salvageContainer.iter()) {
      if (idx++ < startOffset) continue;
      if (
        examined >= MAX_EXPIRE_SCAN ||
        expired.length >= MAX_EXPIRE_PER_TICK
      ) {
        reachedEnd = false;
        break;
      }
      examined++;
      if (row.expiresMicros <= now) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          expired.push(row);
          cursorExpired++;
        }
      } else if (
        scheduleAvailable &&
        !ctx.db.salvageExpirySchedule.salvageId.find(row.id)
      ) {
        registerSalvageExpiry(ctx, row.id, row.expiresMicros);
      }
    }

    if (ctx.db.salvageExpiryCursor?.id) {
      const nextOffset = reachedEnd
        ? 0
        : Math.max(0, startOffset + examined - cursorExpired);
      const nextCursor = { id: 0, skipCount: BigInt(nextOffset) };
      if (cursorRow) ctx.db.salvageExpiryCursor.id.update(nextCursor);
      else ctx.db.salvageExpiryCursor.insert(nextCursor);
    }
  }

  for (const row of expired) {
    if (ctx.db.tractorBeamLink?.by_target) {
      const holders: string[] = [];
      for (const link of ctx.db.tractorBeamLink.by_target.filter([
        "salvage_container",
        row.id,
      ]))
        holders.push(link.characterId);
      for (const characterId of holders) {
        ctx.db.tractorBeamLink.characterId.delete(characterId);
        if (ctx.db.tractorBeamMotion?.characterId.find(characterId))
          ctx.db.tractorBeamMotion.characterId.delete(characterId);
      }
    }

    const leftoverItems = unownedItemsInContainer(ctx, row.containerId);
    for (const item of leftoverItems) {
      if (item.characterId !== "") continue;
      ctx.db.inventoryItem.id.delete(item.id);
      if (ctx.db.inventoryItemMembership?.itemId.find(item.id))
        ctx.db.inventoryItemMembership.itemId.delete(item.id);
      if (ctx.db.inventoryItemPin?.itemId.find(item.id))
        ctx.db.inventoryItemPin.itemId.delete(item.id);
      forgetRoll(ctx, item.id);
    }

    if (ctx.db.inventoryContainerScope?.containerId.find(row.containerId))
      ctx.db.inventoryContainerScope.containerId.delete(row.containerId);
    if (ctx.db.inventoryContainer?.id.find(row.containerId))
      ctx.db.inventoryContainer.id.delete(row.containerId);
    unregisterSalvageExpiry(ctx, row.id);
    ctx.db.salvageContainer.id.delete(row.id);
  }
}

/**
 * Public filtered view: salvage containers with something in them, on the viewer's current
 * admitted deck/ship or in nearby space cells via `spaceObserver`.
 */
export function visibleSalvageContainers(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const space = salvageInSpace(ctx);
  let ships: Set<string> | undefined;
  const seesShip = (id: string) =>
    (ships ??= new Set(visibleShipIds(ctx))).has(id);
  const weigh =
    space.some((row) => row.kind === "ore_chunk") && oreReach(ctx, actor);
  const found = new Map(
    [...salvageAboard(ctx, actor, true), ...space].map((row) => [
      row.id,
      projectSalvage(
        ctx,
        row,
        weigh && row.kind === "ore_chunk" && !row.shipId ? weigh(row) : 0,
        actor,
        seesShip,
      ),
    ]),
  );
  return [...found.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

function salvageAboard(
  ctx: ReadContext,
  actor: CharacterRow,
  showTransfers = false,
) {
  const found = [];
  if (!ctx.db.evaBody?.characterId.find(actor.id) && actor.shipId) {
    const loc = ctx.db.constructionLocation?.characterId.find(actor.id);
    const instance = ctx.db.constructionInstance?.id.find(actor.shipId);
    const hasInstance = Boolean(instance);
    const interiorAllowed = !hasInstance
      ? true
      : ownedGameShipAccess(ctx, actor.shipId, loc?.deckId ?? "")
          .readInterior ||
        acceptedPassengerAccess(ctx, actor.id).readInterior ||
        acceptedStationVisitorAccess(ctx, actor.id).readInterior;

    if (interiorAllowed) {
      const deck =
        instance && loc && ctx.db.constructionDeck?.id
          ? ctx.db.constructionDeck.id.find(loc.deckId)
          : undefined;
      // Resolved at the first container: it reads the position, which changes at every walking step.
      let visibility: ReturnType<typeof resolveInteriorVisibility> | undefined;
      let scanned = 0;
      // On a station the hangar below a pad is a deck of its own for each ship.
      const place = loc ? undefined : stationPlace(ctx, actor),
        here = loc?.deckId ?? stationDeckOf(ctx, actor.id);
      let sight: ReturnType<typeof stationSight> | undefined;
      for (const row of ctx.db.salvageContainer.by_ship.filter(actor.shipId)) {
        if (++scanned > MAX_VISIBLE_SCAN) break;
        if (here && row.deckId && row.deckId !== here) continue;
        if (!holdsLoot(ctx, row.containerId)) continue;
        if (row.id.startsWith("floor:")) {
          if (!mayAboard(ctx, actor.id, actor.shipId, "cargo")) continue;
          // An operator can follow freight through the closed inner door.
          // Opening it still requires normal sight and reach.
          if (showTransfers && ctx.db.salvageIntake.salvageId.find(row.id)) {
            found.push(row);
            continue;
          }
        }
        if (instance && deck && deck.instanceId === instance.id)
          visibility ??= resolveInteriorVisibility(ctx, actor, instance, deck);
        if (visibility && !visibility.isPointVisible(row.x, row.y)) continue;
        if (place) {
          // On a station only in a room in sight: the name says whose remains they are (#1786).
          sight ??= stationSight(ctx, place);
          if (!sight.seesThing({ deck: place.deck, x: row.x, y: row.y }))
            continue;
        }
        found.push(row);
      }
    }
  }

  return found;
}
function salvageInSpace(ctx: ReadContext) {
  const found = [];
  const origin = ctx.db.worldAdmission ? spaceObserver(ctx) : undefined;
  if (origin) {
    // Freight stays on the deck. Only a spacewalker beside its hatch
    // can see its contents, even if another crew member can see the ship.
    if (ctx.db.evaBody?.characterId.find(origin.admitted.characterId))
      for (const { row } of giantsIn(ctx.db, origin.admitted.systemId)) {
        if (
          Math.hypot(row.x - origin.point.x, row.y - origin.point.y) >
          row.radius + SPACE_DISCOVERY_RADIUS_METERS
        )
          continue;
        const shipId = ctx.db.giantAsteroidPlan.id.find(row.id)?.derelictId;
        if (!shipId) continue;
        for (const pile of ctx.db.salvageContainer.by_ship.filter(shipId)) {
          const at = hatchFreight(ctx.db, pile);
          if (
            at &&
            withinSpaceDiscovery(origin.point, at) &&
            origin.sees(at) &&
            holdsLoot(ctx, at.containerId)
          )
            found.push(at);
        }
      }
    // The exact place of a ship changes at every step, and only what lies at the edge of sight needs it.
    const from = origin.fromShip && vicinityOf(ctx.db, origin.center),
      near = (row: { x: number; y: number }) => {
        const past =
          !from || from === origin.center
            ? 0
            : Math.hypot(row.x - from.x, row.y - from.y) -
              SPACE_DISCOVERY_RADIUS_METERS;
        return Math.abs(past) > VICINITY_STEP_M
          ? past < 0
          : withinSpaceDiscovery(origin.point, row);
      };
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
          if (
            near(row) &&
            origin.sees(row) &&
            (row.id.startsWith("load:") || holdsLoot(ctx, row.containerId))
          )
            found.push(row);
        } catch {
          continue;
        }
      }
    }
  }

  return found;
}

/**
 * Public filtered view: what is inside the salvage a person is close enough to open (#1786). From
 * farther away, and from inside a ship for salvage in space, only the container is told.
 */
export function visibleSalvageItems(ctx: ReadContext) {
  if (!canReadGame(ctx)) return [];
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return [];
  const eva = ctx.db.evaBody?.characterId.find(actor.id),
    piles = eva ? salvageInSpace(ctx) : salvageAboard(ctx, actor);
  // Leave idle subscriptions independent of the character's precise position.
  if (!piles.length) return [];
  const at = eva ?? { x: actor.localX, y: actor.localY },
    containers = piles
      .filter(
        (row) =>
          !row.id.startsWith("load:") && isSalvageReachable(at, row, !!eva),
      )
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (containers.length === 0) return [];

  const out: {
    id: string;
    salvageId: string;
    containerId: string;
    definitionId: string;
    x: number;
    y: number;
    rotated: boolean;
    quantity: number;
    grade: number;
  }[] = [];

  let scanned = 0;
  if (ctx.db.inventoryItem.by_container) {
    outer: for (const c of containers) {
      for (const item of ctx.db.inventoryItem.by_container.filter(
        c.containerId,
      )) {
        if (++scanned > MAX_ITEM_SCAN) break outer;
        if (item.equipmentSlot || item.characterId !== "") continue;
        out.push({
          id: item.id,
          salvageId: c.id,
          containerId: item.containerId,
          definitionId: item.definitionId,
          x: item.x,
          y: item.y,
          rotated: item.rotated,
          quantity: item.quantity ?? 1,
          grade: item.grade ?? 1,
        });
      }
    }
  } else {
    const salvageByContainerId = new Map<string, string>();
    for (const c of containers) salvageByContainerId.set(c.containerId, c.id);
    const source = ctx.db.inventoryItem.by_character
      ? ctx.db.inventoryItem.by_character.filter("")
      : ctx.db.inventoryItem.iter();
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
        grade: item.grade ?? 1,
      });
    }
  }

  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
