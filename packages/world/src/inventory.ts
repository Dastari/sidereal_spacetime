import { evaSuitCheck } from "@sidereal/content/crew-wardrobe";
import { carryLimitOf } from "./ability-state";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { packArmorIssue } from "@sidereal/sim/armor-issue";
import { LAB_STORAGE_FIXTURES } from "../../content/src/storage-fixtures";
import { CABIN_PARTITIONS } from "../../content/src/interior";
import { interactionLineOfSight } from "../../sim/src/interactions";
import { planBackpackEquip } from "@sidereal/sim/backpack-swap";
import { prepareGroundDrop } from "./inventory-ground";
import { createGroundAccess } from "./inventory-ground-access";
import { retargetGroundPlacement } from "@sidereal/sim/ground-placement";
import { holdGoods } from "./law-case";
import { recordItemMove } from "./lifecycle";
import { itemDefinitions, commitPin } from "./item-definitions";
import { requireItemLevel } from "./item-gear";
import {
  bindPickedUp,
  bindWorn,
  holdsBoundItem,
  requireUnbound,
} from "./item-binding";
import { CONSUMABLE_EFFECTS } from "@sidereal/content/consumables";
import { AMMO_REFILL_SPECS } from "@sidereal/content/weapon-ammunition";
import { clearAim } from "./combat";
import { useItemInternal } from "./inventory-consumables";
import { ensureStarterAmmo, settleStarterClothing } from "./personal-kit";
import {
  SenderError,
  t,
  type ReducerCtx,
  type ViewCtx,
  type InferSchema,
} from "spacetimedb/server";
import type world from "./index";
import {
  LEGACY_CREW_WARDROBE_DEFINITIONS,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "../../content/src/inventory";
import {
  automaticStorage,
  validateInventory,
  firstInventoryPlacement,
  type InventorySnapshot,
  type GridItem,
} from "../../sim/src/inventory";
import { activeCharacterFor } from "./active-character";
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "sender" | "db">;
type Context = ReducerCtx<InferSchema<typeof world>>;
function fail(message: string): never {
  throw new SenderError(message);
}
function actorFor(ctx: ReadContext) {
  return activeCharacterFor(ctx.db, ctx.sender);
}
function snapshot(ctx: ReadContext, characterId: string) {
  return legacyInventorySnapshot(ctx, characterId);
}

export function access(ctx: ReadContext, nowMicros = 0n) {
  const actor = actorFor(ctx);
  if (!actor?.connected) return;
  const data = snapshot(ctx, actor.id);
  const defs = itemDefinitions(ctx);
  const bindings = [...ctx.db.storageBinding.by_character.filter(actor.id)];
  const groundAccess = createGroundAccess(ctx, actor, nowMicros);
  const carriedContainer = (id: string, path: string[] = []): boolean => {
    if (path.length > 6 || path.includes(id)) return false;
    const container = data.containers.find((c) => c.id === id);
    if (!container) return false;
    if (!container.parentItemId) return container.carried;
    const parent = data.items.find((i) => i.id === container.parentItemId);
    return (
      !!parent &&
      (!!parent.equipmentSlot ||
        carriedContainer(parent.containerId, [...path, id]))
    );
  };
  const canContainer = (id: string, path: string[] = []): boolean => {
    if (path.length > 6 || path.includes(id)) return false;
    const container = data.containers.find((c) => c.id === id);
    if (!container) return false;
    if (container.parentItemId) {
      const parent = data.items.find((i) => i.id === container.parentItemId);
      return (
        !!parent &&
        (!!parent.equipmentSlot ||
          canContainer(parent.containerId, [...path, id]))
      );
    }
    const binding = bindings.find((binding) => binding.containerId === id);
    if (binding?.placementId.startsWith("ground:"))
      return !!groundAccess.position(container, binding, 1.8);
    const fixture = LAB_STORAGE_FIXTURES.find(
      (fixture) => fixture.placementId === binding?.placementId,
    );
    const x = fixture?.x ?? container.localX,
      y = fixture?.y ?? container.localY;
    return (
      container.carried ||
      (container.shipId === actor.shipId &&
        Math.hypot(x - actor.localX, y - actor.localY) <= 1.8 &&
        interactionLineOfSight(
          actor.localX,
          actor.localY,
          fixture?.approachX ?? x,
          fixture?.approachY ?? y,
          CABIN_PARTITIONS,
        ))
    );
  };
  const canItem = (id: string) => {
    const item = data.items.find((i) => i.id === id);
    return !!item && (!!item.equipmentSlot || canContainer(item.containerId));
  };
  const pockets = data.containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  return {
    actor,
    /** What this character can carry (#471). */
    carryLimitKg: carryLimitOf(ctx.db, actor.id),
    data,
    pockets,
    canItem,
    canContainer,
    carriedContainer,
    bindings,
    groundAccess,
    defs,
  };
}
export const stateProjection = t.row("InventoryStatus", {
  revision: t.u64(),
  kitGranted: t.bool(),
  pocketsId: t.string().primaryKey(),
  carriedMassKg: t.f64(),
  carryLimitKg: t.f64(),
});
export const itemProjection = t.row("VisibleInventoryItem", {
  id: t.string().primaryKey(),
  definitionId: t.string(),
  containerId: t.string(),
  equipmentSlot: t.string(),
  x: t.i32(),
  y: t.i32(),
  rotated: t.bool(),
  quantity: t.u32(),
  grade: t.u8(),
});
export const containerProjection = t.row("VisibleInventoryContainer", {
  placementId: t.string(),
  id: t.string().primaryKey(),
  parentItemId: t.string(),
  kind: t.string(),
  name: t.string(),
  width: t.u32(),
  height: t.u32(),
  maxMassKg: t.f64(),
  capacityLitres: t.f64(),
  amountLitres: t.f64(),
  liquidType: t.string(),
  carried: t.bool(),
});
export const hotbarProjection = t.row("VisibleInventoryHotbar", {
  slot: t.u8().primaryKey(),
  itemId: t.string(),
});
export function inventoryStateView(ctx: ReadContext) {
  const a = access(ctx);
  if (!a?.pockets) return [];
  const state = ctx.db.inventoryState.characterId.find(a.actor.id);
  if (!state) return [];
  return [
    {
      revision: state.revision,
      kitGranted: state.kitGranted,
      pocketsId: a.pockets.id,
      carriedMassKg: validateInventory(
        a.data,
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets.id,
        a.carryLimitKg,
      ),
      carryLimitKg: a.carryLimitKg,
    },
  ];
}
export function inventoryItemsView(ctx: ReadContext) {
  const a = access(ctx);
  return a
    ? a.data.items
        .filter((i) => a.canItem(i.id))
        .map(
          ({
            id,
            definitionId,
            containerId,
            equipmentSlot,
            x,
            y,
            rotated,
            grade,
            quantity,
          }) => ({
            id,
            definitionId,
            containerId,
            equipmentSlot,
            x,
            y,
            rotated,
            quantity: quantity ?? 1,
            grade: grade ?? 1,
          }),
        )
    : [];
}
export function inventoryContainersView(ctx: ReadContext) {
  const a = access(ctx);
  return a
    ? a.data.containers
        .filter((c) => a.canContainer(c.id))
        .map(
          ({
            id,
            parentItemId,
            kind,
            name,
            width,
            height,
            maxMassKg,
            capacityLitres,
            amountLitres,
            liquidType,
          }) => ({
            id,
            parentItemId,
            kind,
            name,
            width,
            height,
            maxMassKg,
            capacityLitres,
            amountLitres,
            liquidType,
            carried: a.carriedContainer(id),
            placementId:
              a.bindings.find((binding) => binding.containerId === id)
                ?.placementId ?? "",
          }),
        )
    : [];
}
export function inventoryHotbarView(ctx: ReadContext) {
  const a = access(ctx);
  return a
    ? [...ctx.db.inventoryHotbar.by_character.filter(a.actor.id)].map(
        ({ slot, itemId }) => ({
          slot,
          itemId: a.canItem(itemId) ? itemId : "",
        }),
      )
    : [];
}
function claimKitInternal(ctx: Context) {
  const actor = actorFor(ctx);
  if (!actor?.connected) fail("Enter the lab before claiming equipment");
  if (ctx.db.inventoryState.characterId.find(actor.id)?.kitGranted) {
    seedStorageInternal(ctx, actor.id);
    seedCharacterUniformsInternal(ctx, actor.id);
    return;
  }
  const characterId = actor.id,
    uuid = () => ctx.newUuidV4().toString(),
    defs = itemDefinitions(ctx);
  const grid = (
    name: string,
    width: number,
    height: number,
    maxMassKg: number,
    carried = false,
    parentItemId = "",
    localX = 0,
    localY = 0,
  ) => {
    const row = {
      id: uuid(),
      characterId,
      parentItemId,
      kind: "grid",
      name,
      width,
      height,
      maxMassKg,
      capacityLitres: 0,
      amountLitres: 0,
      liquidType: "",
      shipId: actor.shipId,
      localX,
      localY,
      carried,
    };
    ctx.db.inventoryContainer.insert(row);
    return row.id;
  };
  const item = (
    definitionId: string,
    containerId: string,
    x: number,
    y: number,
    equipmentSlot = "",
    quantity = 1,
  ) => {
    const row = {
      grade: 1,
      id: uuid(),
      characterId,
      definitionId,
      containerId,
      equipmentSlot,
      x,
      y,
      rotated: false,
      quantity,
    };
    defs.stage(row.id, definitionId);
    ctx.db.inventoryItem.insert(row);
    commitPin(ctx, defs, row.id);
    return row.id;
  };
  grid("Pockets", 4, 2, 6, true);
  const pack = item("field-pack", "", 0, 0, "back");
  item("wardrobe-basic-jumpsuit", "", 0, 0, "uniform");
  item("wardrobe-basic-deck-boots", "", 0, 0, "boots");
  const packGrid = grid("Field backpack", 8, 6, 24, false, pack);
  item("compact-pistol", packGrid, 0, 0);
  item("carbine", packGrid, 2, 0);
  item("scanner", packGrid, 4, 0);
  item("medkit", packGrid, 5, 0);
  item("power-cell", packGrid, 7, 0);
  const canister = item("resource-canister", packGrid, 0, 2);
  item("ammo-mag-sidearm", packGrid, 4, 2, "", 2);
  item("ammo-mag-carbine", packGrid, 5, 2, "", 2);
  const liquid = (
    name: string,
    parentItemId: string,
    capacityLitres: number,
    amountLitres: number,
    x: number,
    y: number,
  ) =>
    ctx.db.inventoryContainer.insert({
      id: uuid(),
      characterId,
      parentItemId,
      kind: "liquid",
      name,
      width: 0,
      height: 0,
      maxMassKg: capacityLitres * 0.8,
      capacityLitres,
      amountLitres,
      liquidType: "fuel",
      shipId: actor.shipId,
      localX: x,
      localY: y,
      carried: false,
    });
  liquid("Canister reservoir", canister, 5, 2, 0, 0);
  const crate = grid("Storage supply crate", 6, 6, 500, false, "", -3.1, 3);
  item("long-rifle", crate, 0, 0);
  item("heavy-handgun", crate, 2, 0);
  item("ammo-mag-heavy-slug", crate, 4, 0, "", 2);
  item("ammo-mag-penetrator", crate, 5, 0, "", 2);
  liquid("Engineering fuel tank", "", 100, 20, -3.1, -6);
  seedStorageInternal(ctx, actor.id);
  seedCharacterUniformsInternal(ctx, actor.id);
  const data = snapshot(ctx, actor.id),
    pockets = data.containers.find((c) => c.carried)!;
  validateInventory(
    data,
    defs.grid,
    LIQUID_DENSITY_KG_PER_LITRE,
    pockets.id,
    carryLimitOf(ctx.db, characterId),
  );
  ctx.db.inventoryState.insert({ characterId, revision: 1n, kitGranted: true });
  for (let slot = 0; slot < 5; slot++)
    ctx.db.inventoryHotbar.insert({
      id: `${characterId}:${slot}`,
      characterId,
      slot,
      itemId: "",
    });
  settleStarterClothing(ctx, characterId);
}
type Mutation = { expectedRevision: bigint; operationId: string };
export function transaction(
  ctx: Context,
  args: Mutation,
  kind: string,
  request: unknown,
  apply: (
    a: NonNullable<ReturnType<typeof access>> & { causationId?: string },
  ) => void,
  // Developer delivery supplies the authorised recipient's inventory. The reducer sender stays the editor.
  a = access(ctx, ctx.timestamp.microsSinceUnixEpoch),
) {
  if (!a?.pockets) fail("Character inventory unavailable");
  if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(args.operationId))
    fail("Invalid inventory operation ID");
  const state = ctx.db.inventoryState.characterId.find(a.actor.id);
  if (!state) fail("Claim starter equipment first");
  const serialized = JSON.stringify([
    kind,
    args.expectedRevision.toString(),
    request,
  ]);
  const receiptId = `${a.actor.id}:${args.operationId}`,
    receipt = ctx.db.inventoryReceipt.id.find(receiptId);
  if (receipt) {
    if (receipt.request !== serialized)
      fail("Operation ID reused with a different request");
    return;
  }
  if (state.revision !== args.expectedRevision)
    fail("Inventory revision conflict");
  // Only the answer to the law itself takes goods out of an open case (#718).
  const goodsKept =
    kind === "law-answer" ? undefined : holdGoods(ctx.db, a.actor.id);
  try {
    // Lifecycle events for the items this operation moves carry its receipt as causation.
    apply(Object.assign(a, { causationId: receiptId }));
  } catch (error) {
    if (error instanceof SenderError) throw error;
    fail(
      error instanceof Error ? error.message : "Invalid inventory operation",
    );
  }
  goodsKept?.();
  // Spacers on a pad have no public way out except through the curtain.
  // Keep the worn suit intact across swaps, stowing, drops and destruction.
  if (ctx.db.evaBody?.characterId.find(a.actor.id)?.phase === "bay") {
    const equipped = [...ctx.db.inventoryItem.by_character.filter(a.actor.id)]
      .filter((i) => i.equipmentSlot)
      .map((i) => ({ slot: i.equipmentSlot, id: i.definitionId }));
    if (!evaSuitCheck(equipped).ready)
      fail("Keep your suit on until you are inside");
  }
  synchronizeLegacyInventory(ctx, a.actor.id, a.data);
  const revision = state.revision + 1n;
  ctx.db.inventoryState.characterId.update({ ...state, revision });
  const receipts = [
    ...ctx.db.inventoryReceipt.by_character.filter(a.actor.id),
  ].sort((x, y) => (x.revision < y.revision ? -1 : 1));
  while (receipts.length >= 128)
    ctx.db.inventoryReceipt.id.delete(receipts.shift()!.id);
  ctx.db.inventoryReceipt.insert({
    id: receiptId,
    characterId: a.actor.id,
    operationId: args.operationId,
    request: serialized,
    revision,
  });
}
export function commitItems(
  ctx: Context,
  a: NonNullable<ReturnType<typeof access>> & { causationId?: string },
  items: GridItem[],
) {
  validateInventory(
    { ...a.data, items },
    a.defs.grid,
    LIQUID_DENSITY_KG_PER_LITRE,
    a.pockets!.id,
    a.carryLimitKg,
  );
  for (const item of items) {
    const old = a.data.items.find((i) => i.id === item.id)!;
    if (JSON.stringify(old) !== JSON.stringify(item)) {
      ctx.db.inventoryItem.id.update({ ...old, ...item });
      recordItemMove(ctx, old, item, {
        causationId: a.causationId ?? `inventory:${a.actor.id}`,
        actorId: a.actor.id,
      });
      if (item.equipmentSlot && !old.equipmentSlot)
        bindWorn(ctx, a.actor.id, item.id);
      if (
        !old.equipmentSlot &&
        !a.carriedContainer(old.containerId) &&
        (item.equipmentSlot || a.carriedContainer(item.containerId))
      )
        bindPickedUp(ctx, a.actor.id, item.id);
    }
  }
  // A swap can lay the old item where the new one lay.
  for (const item of items)
    if (
      a.bindings.some(
        (b) =>
          b.containerId === item.containerId &&
          b.placementId.startsWith("ground:"),
      ) &&
      a.data.items.find((i) => i.id === item.id)!.containerId !==
        item.containerId
    )
      requireUnbound(ctx, item.id);
  // Ground wrappers have no identity of their own once their item is retrieved.
  for (const binding of a.bindings.filter((b) =>
    b.placementId.startsWith("ground:"),
  )) {
    if (!items.some((item) => item.containerId === binding.containerId)) {
      ctx.db.storageBinding.id.delete(binding.id);
      ctx.db.inventoryContainer.id.delete(binding.containerId);
    }
  }
}
export function equip(
  ctx: Context,
  a: NonNullable<ReturnType<typeof access>>,
  itemId: string,
) {
  if (!a.canItem(itemId)) fail("Item is out of reach");
  const item = a.data.items.find((i) => i.id === itemId)!,
    slot = a.defs.item(item).equipSlot;
  if (!slot) fail("Item cannot be equipped");
  if ((item.quantity ?? 1) > 1) fail("Split stack before equipping");
  if (item.equipmentSlot === slot) return;
  requireItemLevel(ctx, a.actor.id, item);
  const previous = a.data.items.find((i) => i.equipmentSlot === slot);
  if (slot === "back") {
    const plan = (data: typeof a.data, destination?: string) =>
      planBackpackEquip(
        data,
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        a.carryLimitKg,
        item.id,
        destination,
      );
    let swapped: GridItem[];
    try {
      swapped = plan(a.data);
    } catch (error) {
      if (!previous) throw error;
      // Exchanging into the incoming source may be impossible (e.g. the new
      // pack is inside the old pack). Stage a server-positioned drop instead.
      const drop = prepareGroundDrop(ctx, a, previous.id);
      const data = {
        ...a.data,
        containers: [...a.data.containers, drop.container],
      };
      swapped = plan(data, drop.container.id);
      commitItems(ctx, { ...a, data }, swapped);
      ctx.db.inventoryContainer.insert(drop.container);
      ctx.db.storageBinding.insert(drop.binding);
      // Its contents may have moved to the new pack, so look only now.
      requireUnbound(ctx, previous.id);
      return;
    }
    commitItems(ctx, a, swapped);
    const binding =
      previous &&
      a.bindings.find(
        (b) =>
          b.containerId === item.containerId &&
          b.placementId.startsWith("ground:"),
      );
    if (binding)
      ctx.db.storageBinding.id.update({
        ...binding,
        placementId: retargetGroundPlacement(binding.placementId, previous.id),
      });
    return;
  }
  let items = a.data.items.map((i) =>
    i.id === itemId
      ? {
          ...i,
          containerId: "",
          equipmentSlot: slot,
          x: 0,
          y: 0,
          rotated: false,
        }
      : i,
  );
  if (previous) {
    // Hand swaps retain possession; only explicit moves may stow a weapon in world storage. What is
    // bound stays with its owner in the same way.
    const keep = slot === "hand" || holdsBoundItem(ctx, previous.id);
    items = items.map((i) =>
      i.id === previous.id
        ? {
            ...i,
            containerId: item.containerId,
            equipmentSlot: "",
            x: item.x,
            y: item.y,
            rotated: item.rotated,
          }
        : i,
    );
    const staged: InventorySnapshot = { ...a.data, items };
    const worn = automaticStorage(a.data, a.pockets?.id);
    // The place the new item came from is a good one, unless it is in a bag
    // that is packed away.
    const packed =
      a.carriedContainer(item.containerId) && !worn.includes(item.containerId);
    const destinations = keep
      ? [...new Set([item.containerId, ...worn])].filter((id) =>
          worn.includes(id),
        )
      : packed
        ? worn
        : [item.containerId];
    const location = destinations
      .map((containerId) =>
        firstInventoryPlacement(
          staged,
          a.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          a.pockets!.id,
          a.carryLimitKg,
          previous.id,
          containerId,
        ),
      )
      .find((placement) => placement !== undefined);
    if (!location)
      fail(
        keep
          ? slot === "hand"
            ? "No carried storage space to stow the currently held item"
            : "No room in your bags for the item you wear now"
          : "No room to stow currently equipped item",
      );
    items = items.map((i) =>
      i.id === previous.id ? { ...i, ...location } : i,
    );
  }
  commitItems(ctx, a, items);
  if (slot === "hand") findPlaceOnBar(ctx, a.actor.id, itemId);
}
/** What is taken into the hands goes to the first free place of the bar, if it has none yet. */
function findPlaceOnBar(ctx: Context, characterId: string, itemId: string) {
  const places = [0, 1, 2, 3, 4].map((slot) =>
    ctx.db.inventoryHotbar.id.find(`${characterId}:${slot}`),
  );
  if (places.some((place) => place?.itemId === itemId)) return;
  const free = places.find((place) => place && !place.itemId);
  if (free) ctx.db.inventoryHotbar.id.update({ ...free, itemId });
}
export function moveItem(
  ctx: Context,
  args: Mutation & {
    itemId: string;
    containerId: string;
    x: number;
    y: number;
    rotated: boolean;
  },
) {
  transaction(
    ctx,
    args,
    "move",
    [args.itemId, args.containerId, args.x, args.y, args.rotated],
    (a) => {
      if (!a.canItem(args.itemId) || !a.canContainer(args.containerId))
        fail("Item or destination is out of reach");
      if (
        a.bindings.some(
          (b) =>
            b.containerId === args.containerId &&
            b.placementId.startsWith("ground:"),
        )
      )
        fail("Use Drop to place an item on the ground");
      const moved = a.data.items.find((i) => i.id === args.itemId);
      const items = a.data.items.map((i) =>
        i.id === args.itemId
          ? {
              ...i,
              containerId: args.containerId,
              equipmentSlot: "",
              x: args.x,
              y: args.y,
              rotated: args.rotated,
            }
          : i,
      );
      commitItems(ctx, a, items);
      if (moved?.equipmentSlot === "hand" && ctx.db.combatAim)
        clearAim(ctx, a.actor.id);
    },
  );
}
export function equipItem(ctx: Context, args: Mutation & { itemId: string }) {
  transaction(ctx, args, "equip", [args.itemId], (a) =>
    equip(ctx, a, args.itemId),
  );
}
export function unequipItem(
  ctx: Context,
  args: Mutation & { itemId: string; destinationContainerId: string },
) {
  transaction(
    ctx,
    args,
    "unequip",
    [args.itemId, args.destinationContainerId],
    (a) => {
      if (!a.canItem(args.itemId)) fail("Item is out of reach");
      const item = a.data.items.find((i) => i.id === args.itemId)!;
      if (!item.equipmentSlot) fail("Item is not equipped");
      let targets: string[];
      if (args.destinationContainerId) {
        if (
          !a.canContainer(args.destinationContainerId) ||
          a.bindings.some(
            (b) =>
              b.containerId === args.destinationContainerId &&
              b.placementId.startsWith("ground:"),
          )
        )
          fail("Destination is unavailable");
        targets = [args.destinationContainerId];
      } else if (item.equipmentSlot === "back") {
        // Unequipping a backpack without an explicit container stows into pockets only;
        // never drop implicitly onto the ground.
        targets = [a.pockets!.id];
      } else {
        targets = automaticStorage(a.data, a.pockets?.id);
      }
      let location: ReturnType<typeof firstInventoryPlacement>;
      for (const containerId of targets) {
        location = firstInventoryPlacement(
          a.data,
          a.defs.grid,
          LIQUID_DENSITY_KG_PER_LITRE,
          a.pockets!.id,
          a.carryLimitKg,
          item.id,
          containerId,
        );
        if (location) break;
      }
      if (!location) fail("No room to unequip item");
      const items = a.data.items.map((i) =>
        i.id === item.id ? { ...i, ...location } : i,
      );
      commitItems(ctx, a, items);
      if (item.equipmentSlot === "hand" && ctx.db.combatAim)
        clearAim(ctx, a.actor.id);
    },
  );
}
export function assignHotbar(
  ctx: Context,
  args: Mutation & { slot: number; itemId: string },
) {
  transaction(ctx, args, "hotbar-assign", [args.slot, args.itemId], (a) => {
    if (!Number.isInteger(args.slot) || args.slot < 0 || args.slot > 4)
      fail("Hotbar slot must be 0..4");
    if (args.itemId) {
      const item = a.data.items.find((i) => i.id === args.itemId);
      const def = item && a.defs.item(item);
      if (
        !item ||
        !a.canItem(args.itemId) ||
        (!def?.equipSlot &&
          !CONSUMABLE_EFFECTS[item.definitionId] &&
          AMMO_REFILL_SPECS[item.definitionId]?.supplyKind !== "magazine")
      )
        fail("Hotbar requires an accessible equippable or consumable item");
    }
    const bar = ctx.db.inventoryHotbar,
      put = (slot: number, itemId: string) =>
        bar.id.update({
          ...{ id: `${a.actor.id}:${slot}`, characterId: a.actor.id },
          ...{ slot, itemId },
        });
    // A thing has one place on the bar. What lay on the new one takes its old one.
    let there = bar.id.find(`${a.actor.id}:${args.slot}`)?.itemId ?? "";
    for (let slot = 0; args.itemId && slot < 5; slot++)
      if (
        slot !== args.slot &&
        bar.id.find(`${a.actor.id}:${slot}`)?.itemId === args.itemId
      ) {
        put(slot, there);
        there = "";
      }
    put(args.slot, args.itemId);
  });
}
export function activateHotbar(
  ctx: Context,
  args: Mutation & { slot: number },
) {
  transaction(ctx, args, "hotbar-activate", [args.slot], (a) => {
    if (!Number.isInteger(args.slot) || args.slot < 0 || args.slot > 4)
      fail("Hotbar slot must be 0..4");
    const itemId = ctx.db.inventoryHotbar.id.find(
      `${a.actor.id}:${args.slot}`,
    )?.itemId;
    if (!itemId) fail("Hotbar slot is empty");
    if (!a.canItem(itemId)) fail("Item is out of reach");
    const item = a.data.items.find((i) => i.id === itemId)!;
    const def = a.defs.item(item);
    if (def.equipSlot) equip(ctx, a, itemId);
    else if (
      CONSUMABLE_EFFECTS[item.definitionId] ||
      AMMO_REFILL_SPECS[item.definitionId]?.supplyKind === "magazine"
    )
      useItemInternal(ctx, a, itemId, "");
    else fail("Item cannot be equipped or used");
  });
}

/** Idempotent fixture migration: retain the old crate UUID/contents; add only empty storage. */
function seedStorageInternal(ctx: Context, characterId: string) {
  const actor = ctx.db.character.id.find(characterId);
  if (!actor) return;
  const containers = [
    ...ctx.db.inventoryContainer.by_character.filter(characterId),
  ];
  const legacy = containers.find(
    (c) =>
      c.name === "Storage supply crate" &&
      !c.parentItemId &&
      !c.carried &&
      c.kind === "grid",
  );
  if (!legacy) return; // Starter kit has not been issued; do not mint inventory implicitly.
  let changed = false;
  for (const [index, fixture] of LAB_STORAGE_FIXTURES.entries()) {
    const id = characterId + ":" + fixture.placementId;
    if (ctx.db.storageBinding.id.find(id)) continue;
    let container = legacy;
    if (index !== 0) {
      container = ctx.db.inventoryContainer.insert({
        ...legacy,
        id: ctx.newUuidV4().toString(),
        name: fixture.name,
        width: fixture.width,
        height: fixture.height,
        maxMassKg: fixture.maxMassKg,
        localX: fixture.x,
        localY: fixture.y,
      });
    }
    ctx.db.storageBinding.insert({
      id,
      characterId,
      containerId: container.id,
      placementId: fixture.placementId,
    });
    changed = true;
  }
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (changed && state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
}

/** Owner-requested one-time uniform delivery into the four existing ship crates.
 * Stable item/container UUIDs, old placements, nested cargo and equipment survive.
 * This is fixed lab content seeding, not an arbitrary client mint capability. */
function seedCharacterUniformsInternal(
  ctx: Context,
  characterId: string,
): boolean {
  const issued = ctx.db.characterUniformIssue.characterId.find(characterId);
  const a = ctx.db.character.id.find(characterId);
  const defs = itemDefinitions(ctx);
  if (!a) return false;
  const data = snapshot(ctx, characterId),
    bindings = [...ctx.db.storageBinding.by_character.filter(characterId)];
  const supplies = LAB_STORAGE_FIXTURES.map((f) =>
    data.containers.find(
      (c) =>
        c.id ===
        bindings.find((b) => b.placementId === f.placementId)?.containerId,
    ),
  );
  const pockets = data.containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  if (!pockets || supplies.some((c) => !c)) return false;
  if (issued) {
    const changed = supplies.filter((c) => c!.width < 14 || c!.height < 14);
    for (const c of changed)
      ctx.db.inventoryContainer.id.update({
        ...c!,
        width: Math.max(14, c!.width),
        height: Math.max(14, c!.height),
      });
    const state = ctx.db.inventoryState.characterId.find(characterId);
    if (changed.length && state)
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
    return true;
  }
  if (
    data.items.length + LEGACY_CREW_WARDROBE_DEFINITIONS.length > 128 ||
    data.containers.length + 10 > 24
  )
    return false;
  const ids = supplies.map((c) => c!.id),
    containers = data.containers.map((c) =>
      ids.includes(c.id)
        ? { ...c, width: Math.max(14, c.width), height: Math.max(14, c.height) }
        : c,
    );
  const old = data.items
    .filter((i) => ids.includes(i.containerId))
    .map((i) => {
      const d = defs.item(i);
      return {
        locker: ids.indexOf(i.containerId),
        x: i.x,
        y: i.y,
        width: i.rotated ? d.height : d.width,
        height: i.rotated ? d.width : d.height,
      };
    });
  // The r006 wardrobe (4 uniforms, tier 1 and tier 2 armour). The retired r008 armour
  // is no longer issued; items characters already own stay valid (definitions and art kept).
  const definitions = LEGACY_CREW_WARDROBE_DEFINITIONS.map((code) =>
    defs.preview(code.id),
  ).map((d) => ({
    ...d,
    preferredLocker: d.wardrobeId!.startsWith("uniform-")
      ? 0
      : d.equipSlot === "back"
        ? 3
        : d.wardrobeId!.startsWith("t1-")
          ? 1
          : 2,
  }));
  let plan: ReturnType<typeof packArmorIssue>;
  try {
    plan = packArmorIssue(definitions, 14, 14, 4, old);
  } catch {
    return false;
  }
  const items = [...data.items];
  for (const p of plan.placements) {
    const id = ctx.newUuidV4().toString(),
      d = defs.stage(id, p.definitionId),
      source = supplies[p.locker]!;
    items.push({
      grade: 1,
      id,
      characterId,
      definitionId: d.id,
      containerId: source.id,
      equipmentSlot: "",
      x: p.x,
      y: p.y,
      rotated: false,
      quantity: 1,
    });
    if (d.storage)
      containers.push({
        ...source,
        id: ctx.newUuidV4().toString(),
        parentItemId: id,
        name: d.name + " storage",
        width: d.storage.width,
        height: d.storage.height,
        maxMassKg: d.storage.maxMassKg,
      });
  }
  // A full/overweight legacy crate defers the fixed delivery, never prevents
  // entering the ship or partially issues equipment into existing inventory.
  try {
    validateInventory(
      { items, containers },
      defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      pockets.id,
      carryLimitOf(ctx.db, characterId),
    );
  } catch {
    return false;
  }
  for (const c of containers) {
    const old = data.containers.find((x) => x.id === c.id);
    if (!old) ctx.db.inventoryContainer.insert(c);
    else if (old.width !== c.width || old.height !== c.height)
      ctx.db.inventoryContainer.id.update(c);
  }
  for (const item of items)
    if (!data.items.some((old) => old.id === item.id)) {
      ctx.db.inventoryItem.insert(item);
      commitPin(ctx, defs, item.id);
    }
  ctx.db.characterUniformIssue.insert({ characterId, version: 1 });
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
  return true;
}
export function claimCharacterArmory(ctx: Context, args: Mutation) {
  transaction(ctx, args, "character-uniforms-v1", [], (a) => {
    if (ctx.db.characterUniformIssue.characterId.find(a.actor.id)) return;
    if (
      !a.data.containers.some(
        (c) => !c.parentItemId && !c.carried && a.canContainer(c.id),
      )
    )
      fail("Move within reach of a storage supply crate");
    if (!seedCharacterUniformsInternal(ctx, a.actor.id))
      fail("Make room in the four supply crates before issuing uniforms");
  });
}

/** All direct seeding paths maintain the same sidecars as personal transactions.
 * Private lab storage stays private; no UUIDs or balances are replaced. */
export function claimKit(ctx: Context) {
  const actor = actorFor(ctx);
  const before = actor ? snapshot(ctx, actor.id) : undefined;
  claimKitInternal(ctx);
  if (actor && before) synchronizeLegacyInventory(ctx, actor.id, before);
}
export function seedStorage(ctx: Context, characterId: string) {
  const before = snapshot(ctx, characterId);
  seedStorageInternal(ctx, characterId);
  synchronizeLegacyInventory(ctx, characterId, before);
  ensureStarterAmmo(ctx, characterId);
}
export function seedCharacterUniforms(
  ctx: Context,
  characterId: string,
): boolean {
  const before = snapshot(ctx, characterId);
  const result = seedCharacterUniformsInternal(ctx, characterId);
  synchronizeLegacyInventory(ctx, characterId, before);
  return result;
}
