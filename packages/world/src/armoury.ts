/**
 * The station armoury (#490): cases that never run empty, filled from the item
 * catalogue. What a player takes is a test copy. It works like the real item
 * and disappears when they leave the station; it can never become a real one.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import { planBackpackEquip } from "@sidereal/sim/backpack-swap";
import {
  automaticStorage,
  firstInventoryPlacement,
  validateInventory,
  type GridDefinition,
} from "@sidereal/sim/inventory";
import {
  armouryOf,
  FIXTURE_REACH_M,
  fixtureSide,
} from "@sidereal/sim/station-armoury";
import { clearAim } from "./combat";
import { isAirUnsafe } from "./compartment-pressure";
import { requireBedEquipmentClearance } from "./construction-interactions";
import { transaction } from "./inventory";
import { commitPin, itemDefinitions } from "./item-definitions";
import { recordItemMove } from "./lifecycle";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { characterLevel } from "./item-gear";
import { createRoll, forgetRoll } from "./item-rolls";
import { stationPlaceOf, stationReach } from "./station-visit";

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
const stage = (id: string, d: GridDefinition, a: { id: string }) => ({
  id: `swap:${id}`,
  characterId: a.id,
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
 * Take one entry of a case. A gun or tool goes into the hands and clothing is
 * put on; what was there goes into the worn pack or the pockets. The whole
 * change is worked out first: when something has no room, nothing changes.
 */
export function takeFromArmoury(
  ctx: Context,
  args: {
    crateId: string;
    entryId: string;
    expectedRevision: bigint;
    operationId: string;
  },
) {
  transaction(ctx, args, "armoury-take", [args.crateId, args.entryId], (a) => {
    const place = stationPlaceOf(ctx, a.actor.id),
      crate = place && armouryOf(place.station).get(args.crateId);
    if (
      !place ||
      !crate ||
      !stationReach(
        ctx,
        place,
        fixtureSide(crate, place.x, place.y),
        FIXTURE_REACH_M,
      )
    )
      throw new SenderError("Step up to a case of the armoury");
    const entry = crate.entries.find(({ id }) => id === args.entryId);
    if (!entry) throw new SenderError("That is not in this case");
    const mine = new Map(
      [...ctx.db.armouryCopy.by_character.filter(a.actor.id)].map((c) => [
        ctx.db.inventoryItem.id.find(c.itemId)?.definitionId,
        c.itemId,
      ]),
    );
    const pocketsId = a.pockets!.id,
      limits = [
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        pocketsId,
        CHARACTER_CARRY_LIMIT_KG,
      ] as const;
    let items = [...a.data.items] as ItemRow[],
      containers = [...a.data.containers] as ContainerRow[];
    const change = (id: string, to: Partial<ItemRow>) => {
      items = items.map((i) => (i.id === id ? { ...i, ...to } : i));
    };
    const fit = (id: string) => {
      for (const target of automaticStorage({ items, containers }, pocketsId)) {
        const spot = firstInventoryPlacement(
          { items, containers },
          ...limits,
          id,
          target,
        );
        if (spot) return spot;
      }
    };
    const nameOf = (i: ItemRow) => a.defs.item(i).name;
    const area = (i: ItemRow) => a.defs.item(i).width * a.defs.item(i).height;

    // What comes out of the case, or out of the bag it was put away in.
    const incoming: ItemRow[] = [];
    for (const definitionId of entry.items) {
      const { maxStack = 1, equipSlot } = a.defs.preview(definitionId),
        had = maxStack <= 1 ? mine.get(definitionId) : undefined;
      if (had) {
        const row = items.find((i) => i.id === had);
        if (
          row &&
          equipSlot &&
          !row.equipmentSlot &&
          a.carriedContainer(row.containerId)
        )
          incoming.push(row);
        continue;
      }
      const id = ctx.newUuidV4().toString(),
        d = a.defs.stage(id, definitionId);
      // Ship munitions stand here to look at.
      if (d.massKg > CHARACTER_CARRY_LIMIT_KG)
        throw new SenderError(`${d.name} is too heavy to carry`);
      const row: ItemRow = {
        id,
        characterId: a.actor.id,
        definitionId,
        containerId: "",
        equipmentSlot: "",
        x: 0,
        y: 0,
        rotated: false,
        quantity: maxStack,
      };
      incoming.push(row);
      if (d.storage)
        containers.push({
          ...stage(id, d, a.actor),
          id: ctx.newUuidV4().toString(),
          parentItemId: id,
          name: d.name,
          width: d.storage.width,
          height: d.storage.height,
          maxMassKg: d.storage.maxMassKg,
          shipId: a.actor.shipId,
        });
    }
    if (!incoming.length) fail("You already have this to try");

    const slotOf = (i: ItemRow) =>
      i.quantity > 1 ? undefined : a.defs.item(i).equipSlot;
    // One thing for each slot; the pack first, because the rest may go into it.
    const worn: ItemRow[] = [],
      loose: ItemRow[] = [];
    for (const row of incoming)
      (slotOf(row) && !worn.some((w) => slotOf(w) === slotOf(row))
        ? worn
        : loose
      ).push(row);
    worn.sort(
      (x, y) => Number(slotOf(y) === "back") - Number(slotOf(x) === "back"),
    );
    if (worn.some((i) => slotOf(i) !== "hand") && isAirUnsafe(ctx, a.actor.id))
      fail("There is no air here. Change clothes where you can breathe");
    if (worn.some((i) => ["back", "belt"].includes(slotOf(i)!)))
      requireBedEquipmentClearance(ctx, a.actor.id);

    const replaced: ItemRow[] = [];
    for (const row of worn) {
      const slot = slotOf(row)!,
        old = items.find((i) => i.equipmentSlot === slot);
      if (!items.some((i) => i.id === row.id)) items = [...items, row];
      const on = { containerId: "", equipmentSlot: slot, x: 0, y: 0 };
      if (!old) change(row.id, { ...on, rotated: false });
      else if (slot === "back") {
        // The old pack is emptied into the new one and then packed itself.
        const from = stage(row.id, a.defs.item(row), a.actor);
        containers.push(from);
        change(row.id, { ...on, containerId: from.id, equipmentSlot: "" });
        const targets = containers.filter(
          (c) =>
            c.kind === "grid" &&
            (c.parentItemId === row.id || c.id === pocketsId),
        );
        // A test pack need not come along: its case takes it back empty.
        const aside = stage(old.id, a.defs.item(old), a.actor);
        if (isTestCopy(ctx, old.id)) {
          containers.push(aside);
          targets.unshift(aside);
        }
        let swapped: ItemRow[] | undefined;
        for (const { id } of targets)
          try {
            swapped ??= planBackpackEquip(
              { items, containers },
              ...limits,
              row.id,
              id,
            ) as ItemRow[];
          } catch {}
        if (!swapped)
          throw new SenderError(
            `Your ${nameOf(old)} and what is in it do not fit into the ${nameOf(row)}. Nothing was changed`,
          );
        items = swapped;
        if (items.some((i) => i.id === old.id && i.containerId === aside.id))
          replaced.push(old);
      } else {
        const aside = stage(old.id, a.defs.item(old), a.actor);
        containers.push(aside);
        change(old.id, {
          ...on,
          containerId: aside.id,
          equipmentSlot: "",
          rotated: false,
        });
        change(row.id, { ...on, rotated: false });
        replaced.push(old);
      }
    }
    const tooHeavy = () => {
      try {
        validateInventory({ items, containers }, ...limits);
      } catch (error) {
        if (/carry limit/i.test(String(error)))
          fail(
            `${entry.name} is too heavy with all you carry. Put something down first`,
          );
        throw error;
      }
    };
    tooHeavy();
    const back = new Set<string>();
    for (const old of replaced.sort((x, y) => area(y) - area(x))) {
      // Test clothes go back to their case, so that they do not fill the bag.
      const returnable =
          isTestCopy(ctx, old.id) &&
          !containers.some(
            (c) =>
              c.parentItemId === old.id &&
              (c.kind !== "grid" || items.some((i) => i.containerId === c.id)),
          ),
        spot = returnable && slotOf(old) !== "hand" ? undefined : fit(old.id);
      if (spot) change(old.id, spot);
      else if (returnable) {
        back.add(old.id);
        items = items.filter((i) => i.id !== old.id);
        containers = containers.filter((c) => c.parentItemId !== old.id);
      } else
        throw new SenderError(
          `No room for your ${nameOf(old)} in your backpack or pockets. Make room first; nothing was changed`,
        );
    }
    for (const row of loose) {
      if (items.some((i) => i.id === row.id)) continue;
      items = [...items, row];
      // A full stack, or as much of one as the player can carry.
      let spot = fit(row.id),
        { quantity } = row;
      while (!spot && quantity > 1) {
        change(row.id, { quantity: (quantity = Math.floor(quantity / 2)) });
        spot = fit(row.id);
      }
      if (!spot)
        throw new SenderError(
          `No room for ${nameOf(row)}. Give test items back, or make room`,
        );
      change(row.id, spot);
    }
    containers = containers.filter((c) => !c.id.startsWith("swap:"));
    validateInventory({ items, containers }, ...limits);

    const before = new Map(a.data.items.map((i) => [i.id, i as ItemRow])),
      known = new Set(a.data.containers.map((c) => c.id)),
      level = characterLevel(ctx, a.actor.id);
    for (const box of containers)
      if (!known.has(box.id)) ctx.db.inventoryContainer.insert(box);
    for (const row of items) {
      const old = before.get(row.id);
      if (!old) {
        ctx.db.inventoryItem.insert(row);
        commitPin(ctx, a.defs, row.id);
        createRoll(ctx, {
          itemId: row.id,
          definitionId: row.definitionId,
          level,
          source: "test",
          event: "",
        });
        ctx.db.armouryCopy.insert({
          itemId: row.id,
          characterId: a.actor.id,
          owner: a.actor.owner,
          stationId: place.stationId,
        });
      } else if (JSON.stringify(old) !== JSON.stringify(row)) {
        ctx.db.inventoryItem.id.update(row);
        recordItemMove(ctx, old, row, {
          causationId: a.causationId ?? `armoury:${a.actor.id}`,
          actorId: a.actor.id,
        });
        if (old.equipmentSlot === "hand" && ctx.db.combatAim)
          clearAim(ctx, a.actor.id);
      }
    }
    if (back.size) eraseHeld(ctx, a.actor.id, back);
  });
}

/** Put every test item back in its case. */
export function returnTestItems(
  ctx: Context,
  args: { expectedRevision: bigint; operationId: string },
) {
  let whose = "";
  transaction(ctx, args, "armoury-return", [], (a) => {
    whose = a.actor.id;
    if (
      isAirUnsafe(ctx, whose) &&
      a.data.items.some(
        (i) =>
          i.equipmentSlot &&
          i.equipmentSlot !== "hand" &&
          isTestCopy(ctx, i.id),
      )
    )
      fail("There is no air here. Change clothes where you can breathe");
  });
  // After the receipt: erasing keeps its own books for everybody it touches.
  if (whose) eraseTestItems(ctx, whose);
}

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
 * Test clothes are about to go. Where the one piece of the player's own for
 * that place is in their pack or pockets, they put it on again. With two to
 * choose from, the choice is theirs. Changes the rows given and the tables.
 */
function wearOwnAgain(
  ctx: Context,
  defs: ReturnType<typeof itemDefinitions>,
  items: ItemRow[],
  containers: readonly ContainerRow[],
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
  const own = (slot: string) => {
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
    mine = pack && own("back");
  if (pack && mine && pocketsId) {
    // Back into their own pack with all of it, or everything stays as it is.
    const from = stage(mine.id, defs.item(mine), { id: "" }),
      aside = stage(pack.id, defs.item(pack), { id: "" });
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
        CHARACTER_CARRY_LIMIT_KG,
        mine.id,
        aside.id,
      );
      for (const next of swapped) {
        const row = items.find((i) => i.id === next.id)!;
        if (row === pack || JSON.stringify(row) === JSON.stringify(next))
          continue;
        Object.assign(row, next);
        ctx.db.inventoryItem.id.update({ ...row });
      }
    } catch {}
  }
  for (const { equipmentSlot } of going) {
    const row = equipmentSlot === "back" ? undefined : own(equipmentSlot);
    if (!row) continue;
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
  const inside = (id: string) =>
    containers.filter((c) => c.parentItemId === id);
  const going = new Set(ids);
  if (holder) wearOwnAgain(ctx, defs, items, containers, ids);
  const pockets = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  for (const id of ids)
    for (const box of inside(id))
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
                CHARACTER_CARRY_LIMIT_KG,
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
    for (const box of inside(id)) {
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
