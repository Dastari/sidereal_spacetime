/**
 * Test copies (#490): what a player takes from a rack or a stand of the station
 * (station-racks.ts). A copy works like the real item and disappears when the
 * player leaves the station; it can never become a real one.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { carryLimitOf } from "./ability-state";
import type world from "./index";
import {
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import { planBackpackEquip } from "@sidereal/sim/backpack-swap";
import {
  automaticStorage,
  firstInventoryPlacement,
  type GridDefinition,
} from "@sidereal/sim/inventory";
import { rackIdOf } from "@sidereal/sim/station-racks";
import { itemDefinitions } from "./item-definitions";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { forgetRoll } from "./item-rolls";
import { clothesOnStands, inside, takeFromRack } from "./station-racks";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type ItemRow = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;
type ContainerRow = NonNullable<
  ReturnType<Context["db"]["inventoryContainer"]["id"]["find"]>
>;

const fail = (message: string): never => {
  throw new SenderError(message);
};

export const isTestCopy = (ctx: Pick<ReadContext, "db">, itemId: string) =>
  !!ctx.db.armouryCopy?.itemId.find(itemId);
/** A part split from a test stack is a test stack. */
export function keepTestMark(ctx: Context, fromId: string, toId: string) {
  const mark = ctx.db.armouryCopy?.itemId.find(fromId);
  if (mark) ctx.db.armouryCopy.insert({ ...mark, itemId: toId });
}
/** Test rounds never join a real stack: they would leave the station in it. */
export function refuseMixedStacks(ctx: Context, a: string, b: string) {
  if (isTestCopy(ctx, a) !== isTestCopy(ctx, b))
    fail("Test items cannot be stacked with your own");
}

/** A gun is being reloaded from `before` to `after`. `paid` is how much of that
 * the player's own magazine or cell brings, 0 when it costs nothing. */
export function noteReload(
  ctx: Context,
  characterId: string,
  weaponId: string,
  { before, after, paid }: { before: number; after: number; paid: number },
) {
  const table = ctx.db.armouryRounds;
  if (!table || isTestCopy(ctx, weaponId)) return;
  const old = table.weaponId.find(weaponId),
    own = Math.min(before, old?.own ?? before) + paid;
  if (own >= after) {
    if (old) table.weaponId.delete(weaponId);
  } else if (old) table.weaponId.update({ weaponId, characterId, own });
  else table.insert({ weaponId, characterId, own });
}
/** Take the free rounds back out of a player's own guns. */
function unloadFreeRounds(ctx: Context, characterId: string) {
  for (const { weaponId, own } of [
    ...(ctx.db.armouryRounds?.by_character.filter(characterId) ?? []),
  ]) {
    const row = ctx.db.weaponEnergy.itemId.find(weaponId);
    if (row && row.energy > own)
      ctx.db.weaponEnergy.itemId.update({
        ...row,
        energy: own,
        revision: row.revision + 1n,
      });
    ctx.db.armouryRounds.weaponId.delete(weaponId);
  }
}

/** Rooms for things that change places while a swap is worked out. They are
 * never written: after the swap nothing may be left in one. */
const stage = (id: string, d: GridDefinition) => ({
  id: `swap:${id}`,
  characterId: "",
  parentItemId: "",
  kind: "grid",
  name: "",
  width: d.width,
  height: d.height,
  maxMassKg: Number.MAX_VALUE,
  capacityLitres: 0,
  amountLitres: 0,
  liquidType: "",
  shipId: "",
  localX: 0,
  localY: 0,
  carried: false,
});

/**
 * Take back what a character took from the cases, wherever it is now, and
 * every test item it holds. A real item inside a test pack is moved out first;
 * when it fits nowhere the pack stays, still marked, until the next time.
 */
export function eraseTestItems(ctx: Context, characterId: string) {
  unloadFreeRounds(ctx, characterId);
  if (!ctx.db.armouryCopy) return;
  const ids = new Set(
    [...ctx.db.armouryCopy.by_character.filter(characterId)].map(
      (c) => c.itemId,
    ),
  );
  for (const i of ctx.db.inventoryItem.by_character.filter(characterId))
    if (isTestCopy(ctx, i.id)) ids.add(i.id);
  if (!ids.size) return;
  const byHolder = new Map<string, Set<string>>();
  for (const id of ids) {
    const item = ctx.db.inventoryItem.id.find(id);
    if (!item) ctx.db.armouryCopy.itemId.delete(id);
    else {
      const list = byHolder.get(item.characterId) ?? new Set();
      byHolder.set(item.characterId, list.add(id));
    }
  }
  for (const [holder, list] of byHolder) {
    const before = holder ? legacyInventorySnapshot(ctx, holder) : undefined;
    eraseHeld(ctx, holder, list);
    if (!before) continue;
    synchronizeLegacyInventory(ctx, holder, before);
    const state = ctx.db.inventoryState.characterId.find(holder);
    if (state)
      ctx.db.inventoryState.characterId.update({
        ...state,
        revision: state.revision + 1n,
      });
  }
}
/**
 * Test clothes are about to go. The player's own piece for that place, which
 * hangs on a stand of the station since the swap, comes back on. Otherwise the
 * one in their pack or pockets; with two to choose from, the choice is theirs.
 * Changes the rows given and the tables.
 */
function wearOwnAgain(
  ctx: Context,
  defs: ReturnType<typeof itemDefinitions>,
  holder: string,
  items: ItemRow[],
  containers: ContainerRow[],
  ids: ReadonlySet<string>,
) {
  const pocketsId = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  )?.id;
  const going = items.filter(
    (i) =>
      ids.has(i.id) &&
      i.equipmentSlot &&
      i.equipmentSlot !== "hand" &&
      // Something else may be worn there already, after a swap.
      !items.some((o) => !ids.has(o.id) && o.equipmentSlot === i.equipmentSlot),
  );
  const stations = new Set(
      going.map((i) => ctx.db.armouryCopy.itemId.find(i.id)?.stationId ?? ""),
    ),
    left = new Map(
      going.length && ctx.db.stationRackGuest
        ? clothesOnStands(ctx, holder)
            .filter((c) =>
              [...stations].some((id) => rackIdOf(id, c.containerId)),
            )
            .map((c) => [c.slot, c.item])
        : [],
    );
  /** A piece from a stand among the rows at hand, with what is in it. */
  const join = (item: ItemRow) => {
    const { ids, boxes } = inside(ctx, item.id),
      mine = { ...item, characterId: holder };
    items.push(
      mine,
      ...ids.map((id) => ({
        ...ctx.db.inventoryItem.id.find(id)!,
        characterId: holder,
      })),
    );
    containers.push(...boxes.map((b) => ({ ...b, characterId: holder })));
    return mine;
  };
  const own = (slot: string) => {
    const hung = left.get(slot);
    if (hung) return join(hung);
    const reach = new Set(automaticStorage({ items, containers }, pocketsId)),
      fits = items.filter(
        (i) =>
          !ids.has(i.id) &&
          i.quantity === 1 &&
          reach.has(i.containerId) &&
          defs.item(i).equipSlot === slot,
      );
    return fits.length === 1 ? fits[0] : undefined;
  };
  const pack = going.find((i) => i.equipmentSlot === "back"),
    known = [items.length, containers.length] as const,
    mine = pack && own("back");
  if (pack && mine && pocketsId) {
    // Back into their own pack with all of it, or everything stays as it is.
    const from = stage(mine.id, defs.item(mine)),
      aside = stage(pack.id, defs.item(pack));
    const stay = items
      .filter((i) => !ids.has(i.id) || i === pack)
      .map((i) =>
        i === mine
          ? { ...i, containerId: from.id, x: 0, y: 0, rotated: false }
          : i,
      );
    try {
      const swapped = planBackpackEquip(
        {
          items: stay,
          containers: [
            ...containers.filter(
              (c) => !ids.has(c.parentItemId) || c.parentItemId === pack.id,
            ),
            from,
            aside,
          ],
        },
        defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        pocketsId,
        carryLimitOf(ctx.db, holder),
        mine.id,
        aside.id,
      );
      if (left.has("back")) takeFromRack(ctx, mine.id, holder, pocketsId);
      for (const next of swapped) {
        const row = items.find((i) => i.id === next.id)!;
        if (row === pack || JSON.stringify(row) === JSON.stringify(next))
          continue;
        Object.assign(row, next);
        ctx.db.inventoryItem.id.update({ ...row });
      }
    } catch {
      items.length = known[0];
      containers.length = known[1];
    }
  }
  for (const { equipmentSlot } of going) {
    const row = equipmentSlot === "back" ? undefined : own(equipmentSlot);
    if (!row) continue;
    if (left.has(equipmentSlot) && pocketsId)
      takeFromRack(ctx, row.id, holder, pocketsId);
    Object.assign(row, {
      containerId: "",
      equipmentSlot,
      x: 0,
      y: 0,
      rotated: false,
    });
    ctx.db.inventoryItem.id.update({ ...row });
  }
}
function eraseHeld(ctx: Context, holder: string, ids: ReadonlySet<string>) {
  const defs = itemDefinitions(ctx);
  const containers = [...ctx.db.inventoryContainer.by_character.filter(holder)],
    items = [...ctx.db.inventoryItem.by_character.filter(holder)];
  const bags = (id: string) => containers.filter((c) => c.parentItemId === id);
  const going = new Set(ids);
  if (holder) wearOwnAgain(ctx, defs, holder, items, containers, ids);
  const pockets = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  for (const id of ids)
    for (const box of bags(id))
      for (const own of items.filter((i) => i.containerId === box.id)) {
        if (ids.has(own.id)) continue;
        const spot =
          pockets &&
          automaticStorage({ items, containers }, pockets.id)
            .filter(
              (target) =>
                !going.has(
                  containers.find((c) => c.id === target)!.parentItemId,
                ),
            )
            .map((target) =>
              firstInventoryPlacement(
                { items, containers },
                defs.grid,
                LIQUID_DENSITY_KG_PER_LITRE,
                pockets.id,
                carryLimitOf(ctx.db, holder),
                own.id,
                target,
              ),
            )
            .find(Boolean);
        if (spot) {
          Object.assign(own, spot);
          ctx.db.inventoryItem.id.update({ ...own });
        } else keep(id);
      }
  /** The pack stays with everything it hangs in. */
  function keep(id: string) {
    going.delete(id);
    const outer = containers.find(
      (c) => c.id === items.find((i) => i.id === id)?.containerId,
    );
    if (outer?.parentItemId && going.has(outer.parentItemId))
      keep(outer.parentItemId);
  }
  for (const id of going) {
    const item = items.find((i) => i.id === id);
    for (const box of bags(id)) {
      if (!holder && ctx.db.inventoryContainerScope?.containerId.find(box.id))
        ctx.db.inventoryContainerScope.containerId.delete(box.id);
      ctx.db.inventoryContainer.id.delete(box.id);
    }
    ctx.db.inventoryItem.id.delete(id);
    ctx.db.armouryCopy.itemId.delete(id);
    ctx.db.inventoryItemPin?.itemId.delete(id);
    forgetRoll(ctx, id);
    ctx.db.weaponEnergy?.itemId.delete(id);
    if (!holder) ctx.db.inventoryItemMembership?.itemId.delete(id);
    else
      for (const h of ctx.db.inventoryHotbar?.by_character.filter(holder) ?? [])
        if (h.itemId === id)
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
    // A dropped item lies in a wrapper that exists only for it.
    const wrapper = item && containers.find((c) => c.id === item.containerId);
    if (!wrapper) continue;
    for (const b of ctx.db.storageBinding?.by_character.filter(holder) ?? [])
      if (
        b.containerId === wrapper.id &&
        b.placementId.startsWith("ground:") &&
        !items.some((i) => i.containerId === wrapper.id && !going.has(i.id))
      ) {
        ctx.db.storageBinding.id.delete(b.id);
        ctx.db.inventoryContainer.id.delete(wrapper.id);
      }
  }
}

/** Which of the caller's items are only for trying. */
export const testItemsView = (ctx: ReadContext) =>
  [...ctx.db.armouryCopy.by_owner.filter(ctx.sender)].map(({ itemId }) => ({
    itemId,
  }));
