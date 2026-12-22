import { activeCharacterFor } from "./active-character";
import type { Infer, InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import type { inventoryContainer, inventoryItem } from "./inventory-tables";
import { itemDefinitions, commitPin } from "./item-definitions";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import { STARTER_CLOTHES } from "@sidereal/content/definition-references";
import {
  AMMO_ITEM_IDS,
  compatibleAmmoItemIds,
  weaponSupplyKind,
} from "@sidereal/content/weapon-ammunition";
import {
  firstInventoryPlacement,
  validateInventory,
} from "@sidereal/sim/inventory";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { emitLifecycleEvent, recordLifecycleEvent } from "./lifecycle";
import { planLegacyInventoryMetadata } from "./scoped-inventory-migration";
type Context = ReducerCtx<InferSchema<typeof world>>;
type Container = Infer<typeof inventoryContainer.rowType>;
type Item = Infer<typeof inventoryItem.rowType>;

/** The carried personal kit with the basic clothing the character wears, without lab
 * supply crates, department uniforms or engineering tanks. Internal first-character transaction only. */
export function issuePersonalKit(ctx: Context, characterId: string) {
  const actor = ctx.db.character.id.find(characterId);
  if (!actor?.owner.isEqual(ctx.sender) || !actor.connected)
    throw Error("Owned connected starter character required");
  const prior = ctx.db.inventoryState.characterId.find(characterId);
  if (prior?.kitGranted) return;
  const before = legacyInventorySnapshot(ctx, characterId);
  if (
    prior ||
    before.items.length ||
    before.containers.length ||
    [...ctx.db.inventoryHotbar.by_character.filter(characterId)].length
  )
    throw Error("Existing personal inventory requires explicit recovery");
  const containers: Container[] = [],
    items: Item[] = [],
    used = new Set<string>(),
    defs = itemDefinitions(ctx);
  const uuid = () => {
    const id = ctx.newUuidV4().toString();
    if (
      used.has(id) ||
      ctx.db.inventoryItem.id.find(id) ||
      ctx.db.inventoryContainer.id.find(id)
    )
      throw Error("Fresh personal kit UUID required");
    used.add(id);
    return id;
  };
  const grid = (
    name: string,
    width: number,
    height: number,
    maxMassKg: number,
    carried = false,
    parentItemId = "",
  ) => {
    const id = uuid();
    containers.push({
      id,
      characterId,
      parentItemId,
      kind: "grid",
      name,
      width,
      height,
      maxMassKg,
      carried,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: actor.shipId,
      localX: 0,
      localY: 0,
    });
    return id;
  };
  const item = (
    definitionId: string,
    containerId: string,
    x: number,
    y: number,
    equipmentSlot = "",
    quantity = 1,
  ) => {
    const id = uuid();
    defs.stage(id, definitionId);
    items.push({
      id,
      characterId,
      definitionId,
      containerId,
      x,
      y,
      equipmentSlot,
      rotated: false,
      quantity,
    });
    return id;
  };
  const pockets = grid("Pockets", 4, 2, 6, true);
  const pack = item("field-pack", "", 0, 0, "back");
  item("wardrobe-basic-jumpsuit", "", 0, 0, "uniform");
  item("wardrobe-basic-deck-boots", "", 0, 0, "boots");
  // Container sizes come from each new instance's pinned definition (revision 1 = 8x6, 24 kg).
  const packStorage = defs.item({ id: pack, definitionId: "field-pack" })
    .storage ?? { width: 8, height: 6, maxMassKg: 24 };
  const backpack = grid(
    "Field backpack",
    packStorage.width,
    packStorage.height,
    packStorage.maxMassKg,
    false,
    pack,
  );
  item("compact-pistol", backpack, 0, 0);
  item("carbine", backpack, 2, 0);
  item("scanner", backpack, 4, 0);
  item("medkit", backpack, 5, 0);
  item("power-cell", backpack, 7, 0);
  const canister = item("resource-canister", backpack, 0, 2);
  item("ammo-mag-sidearm", backpack, 0, 4, "", 2);
  item("ammo-mag-carbine", backpack, 1, 2, "", 2);
  const reservoir = defs.item({
    id: canister,
    definitionId: "resource-canister",
  }).reservoir ?? { capacityLitres: 5, liquidType: "fuel" };
  containers.push({
    id: uuid(),
    characterId,
    parentItemId: canister,
    kind: "liquid",
    name: "Canister reservoir",
    width: 0,
    height: 0,
    maxMassKg:
      reservoir.capacityLitres *
      (LIQUID_DENSITY_KG_PER_LITRE[reservoir.liquidType] ?? 1),
    capacityLitres: reservoir.capacityLitres,
    amountLitres: Math.min(2, reservoir.capacityLitres),
    liquidType: reservoir.liquidType,
    shipId: actor.shipId,
    localX: 0,
    localY: 0,
    carried: false,
  });
  validateInventory(
    { items, containers },
    defs.grid,
    LIQUID_DENSITY_KG_PER_LITRE,
    pockets,
    CHARACTER_CARRY_LIMIT_KG,
  );
  for (const c of containers) ctx.db.inventoryContainer.insert(c);
  for (const i of items) {
    ctx.db.inventoryItem.insert(i);
    commitPin(ctx, defs, i.id);
  }
  ctx.db.inventoryState.insert({ characterId, revision: 1n, kitGranted: true });
  for (let slot = 0; slot < 5; slot++)
    ctx.db.inventoryHotbar.insert({
      id: `${characterId}:${slot}`,
      characterId,
      slot,
      itemId: "",
    });
  synchronizeLegacyInventory(ctx, characterId, before);
  settleStarterClothing(ctx, characterId);
}

/** A character boarded on an accepted game ship (a prefab ship) keeps its
 * personal kit: replaying the public kit command must never fall through to the
 * legacy laboratory storage/uniform initializer. */
export function preserveShipKit(ctx: Context): boolean {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  const access = actor && ctx.db.gameShipAccess.shipId.find(actor.shipId);
  if (!access) return false;
  if (
    !actor?.owner.isEqual(ctx.sender) ||
    !actor.connected ||
    !access.owner.isEqual(ctx.sender) ||
    access.characterId !== actor.id ||
    access.instanceId !== actor.shipId ||
    access.lifecycle !== "active"
  )
    throw Error("Ship inventory requires explicit recovery");
  return true;
}

const STARTER_AMMO_MARKER_PREFIX = "starter-ammo-v1:";
const STARTER_AMMO_STACK_QTY = 2;

/**
 * Idempotent, zero-schema-change one-time compatible magazine grant for existing starter
 * characters onboarded before #312. Preserves all existing item UUIDs, positions, and revisions;
 * defers cleanly without failing if carried bags are temporarily full.
 */
export function ensureStarterAmmo(ctx: Context, characterId: string): boolean {
  if (
    !ctx.db.inventoryState ||
    !ctx.db.inventoryContainer ||
    !ctx.db.inventoryItem ||
    !ctx.db.objectLifecycle ||
    typeof ctx.newUuidV4 !== "function"
  )
    return false;
  const markerId = STARTER_AMMO_MARKER_PREFIX + characterId;
  if (ctx.db.objectLifecycle.objectId.find(markerId)) return false;
  const actor = ctx.db.character.id.find(characterId);
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (!actor || !state?.kitGranted) return false;
  const before = legacyInventorySnapshot(ctx, characterId);
  const markDone = (granted: string[]) => {
    recordLifecycleEvent(
      ctx,
      {
        objectId: markerId,
        objectKind: "character",
        frameId: actor.shipId,
      },
      "object.created",
      { causationId: markerId, actorId: characterId },
      { reason: "starter-ammo-v1", granted },
    );
  };
  if (before.items.some((i) => AMMO_ITEM_IDS.includes(i.definitionId))) {
    markDone([]);
    return false;
  }
  const needed = new Set<string>();
  for (const owned of before.items) {
    if (weaponSupplyKind(owned.definitionId) !== "magazine") continue;
    const firstCompat = compatibleAmmoItemIds(owned.definitionId)[0];
    if (firstCompat) needed.add(firstCompat);
  }
  if (!needed.size) {
    markDone([]);
    return false;
  }
  const pockets = before.containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  if (!pockets) return false;
  const carriedContainer = (id: string, path: string[] = []): boolean => {
    if (path.length > 6 || path.includes(id)) return false;
    const c = before.containers.find((x) => x.id === id);
    if (!c) return false;
    if (!c.parentItemId) return c.carried;
    const parent = before.items.find((i) => i.id === c.parentItemId);
    return (
      !!parent &&
      (!!parent.equipmentSlot ||
        carriedContainer(parent.containerId, [...path, id]))
    );
  };
  const equippedPack = before.items.find((i) => i.equipmentSlot === "back");
  const targets = before.containers
    .filter((c) => c.kind === "grid" && carriedContainer(c.id))
    .sort(
      (a, b) =>
        Number(b.parentItemId === equippedPack?.id) -
          Number(a.parentItemId === equippedPack?.id) ||
        Number(b.id === pockets.id) - Number(a.id === pockets.id),
    )
    .map((c) => c.id);
  if (!targets.length) return false;

  const defs = itemDefinitions(ctx);
  const used = new Set<string>();
  const freshUuid = () => {
    for (let i = 0; i < 8; i++) {
      const id = ctx.newUuidV4().toString();
      if (
        !used.has(id) &&
        !ctx.db.inventoryItem.id.find(id) &&
        !ctx.db.inventoryContainer.id.find(id)
      ) {
        used.add(id);
        return id;
      }
    }
    return "";
  };

  let workingItems = [...before.items];
  const created: Item[] = [];
  for (const definitionId of needed) {
    const id = freshUuid();
    if (!id) continue;
    const preview = defs.stage(id, definitionId);
    const maxStack = preview.maxStack ?? 1;
    const qty = Math.min(maxStack, STARTER_AMMO_STACK_QTY);
    const candidate: Item = {
      id,
      characterId,
      definitionId,
      containerId: "",
      equipmentSlot: "",
      x: 0,
      y: 0,
      rotated: false,
      quantity: qty,
    };
    const stagedData = {
      containers: before.containers,
      items: [...workingItems, candidate],
    };
    let placed: ReturnType<typeof firstInventoryPlacement>;
    for (const containerId of targets) {
      placed = firstInventoryPlacement(
        stagedData,
        defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        pockets.id,
        CHARACTER_CARRY_LIMIT_KG,
        id,
        containerId,
      );
      if (placed) break;
    }
    if (!placed) continue;
    const committed: Item = { ...candidate, ...placed };
    workingItems = [...workingItems, committed];
    created.push(committed);
  }
  if (!created.length) return false;
  try {
    validateInventory(
      { containers: before.containers, items: workingItems },
      defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      pockets.id,
      CHARACTER_CARRY_LIMIT_KG,
    );
  } catch {
    return false;
  }
  for (const row of created) {
    ctx.db.inventoryItem.insert(row);
    commitPin(ctx, defs, row.id);
  }
  ctx.db.inventoryState.characterId.update({
    ...state,
    revision: state.revision + 1n,
  });
  synchronizeLegacyInventory(ctx, characterId, before);
  if (actor.shipId && ctx.db.constructionFlightDirty) {
    markShipFlightDirty(ctx, actor.shipId);
  }
  markDone(created.map((r) => r.definitionId));
  return true;
}

/** One marker per garment, so each slot is decided once and on its own. */
const clothingMarker = (characterId: string, slot: string) =>
  `starter-clothing-v1:${characterId}:${slot}`;
const clothingEvent = (ctx: Context, characterId: string, slot: string) => {
  const objectId = clothingMarker(characterId, slot);
  return [
    ctx,
    { objectId, objectKind: "character", frameId: characterId },
    "object.created",
    { causationId: objectId, actorId: characterId },
  ] as const;
};

/** A kit that already holds the basic clothing leaves nothing to give later. */
export function settleStarterClothing(ctx: Context, characterId: string) {
  if (!ctx.db.objectLifecycle) return;
  for (const { equipmentSlot } of STARTER_CLOTHES)
    recordLifecycleEvent(...clothingEvent(ctx, characterId, equipmentSlot), {
      reason: "personal-kit",
    });
}

/**
 * One-time gift of the basic clothing to characters made before it joined the personal kit, worn
 * straight away. Runs on every entry; the markers make it happen once.
 *
 * - An empty slot is filled. A filled one is left alone and settled with nothing given.
 * - A garment that would break the carry limit is not given, and stays due: the next entry tries
 *   again. Nothing is moved, dropped or replaced to make room.
 * - Everything that can refuse is checked before the first write, so a gift that cannot be made
 *   never stops the character entering.
 */
export function giveStarterClothing(ctx: Context, characterId: string) {
  if (!ctx.db.objectLifecycle || !ctx.db.inventoryState) return;
  const due = STARTER_CLOTHES.filter(
    ({ equipmentSlot }) =>
      !ctx.db.objectLifecycle.objectId.find(
        clothingMarker(characterId, equipmentSlot),
      ),
  );
  if (!due.length) return;
  const state = ctx.db.inventoryState.characterId.find(characterId);
  // Without a kit there is nothing to add to; the kit itself brings the clothing.
  if (!state?.kitGranted) return;
  const before = legacyInventorySnapshot(ctx, characterId);
  const pockets = before.containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  const defs = itemDefinitions(ctx);
  const given: Item[] = [];
  for (const { definitionId, equipmentSlot } of due) {
    let garment: Item | undefined;
    try {
      if (!before.items.some((i) => i.equipmentSlot === equipmentSlot)) {
        if (!pockets) continue;
        const id = ctx.newUuidV4().toString();
        if (
          ctx.db.inventoryItem.id.find(id) ||
          ctx.db.inventoryContainer.id.find(id) ||
          ctx.db.inventoryItemPin.itemId.find(id)
        )
          continue;
        defs.stage(id, definitionId);
        garment = {
          id,
          characterId,
          definitionId,
          containerId: "",
          equipmentSlot,
          x: 0,
          y: 0,
          rotated: false,
          quantity: 1,
        };
        const after = {
          containers: before.containers,
          items: [...before.items, ...given, garment],
        };
        validateInventory(
          after,
          defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          pockets.id,
          CHARACTER_CARRY_LIMIT_KG,
        );
        planLegacyInventoryMetadata(characterId, before, after);
      }
      // Throws before writing. No marker means no gift, never a gift without a marker.
      emitLifecycleEvent(...clothingEvent(ctx, characterId, equipmentSlot), {
        reason: "gift",
        given: garment ? garment.definitionId : "",
      });
    } catch {
      continue;
    }
    if (garment) given.push(garment);
  }
  if (!given.length) return;
  for (const row of given) {
    ctx.db.inventoryItem.insert(row);
    commitPin(ctx, defs, row.id);
  }
  ctx.db.inventoryState.characterId.update({
    ...state,
    revision: state.revision + 1n,
  });
  synchronizeLegacyInventory(ctx, characterId, before);
}
