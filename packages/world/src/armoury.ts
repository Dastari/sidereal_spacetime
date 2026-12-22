/**
 * The station armoury (#490): crates that never run empty, filled from the item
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
import { fillArmoury, type ArmouryCrate } from "@sidereal/content/gear-sets";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import {
  firstInventoryPlacement,
  validateInventory,
} from "@sidereal/sim/inventory";
import type { StationWing } from "@sidereal/content/station-plan";
import {
  stationFixtureSize,
  stationToWing,
  wingToStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { transaction } from "./inventory";
import { commitPin, itemDefinitions } from "./item-definitions";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";
import { stationPlaceOf, stationReach } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type ItemRow = NonNullable<
  ReturnType<Context["db"]["inventoryItem"]["id"]["find"]>
>;
type ContainerRow = NonNullable<
  ReturnType<Context["db"]["inventoryContainer"]["id"]["find"]>
>;

/** Free items belong to the developer station only, whoever builds crates elsewhere. */
const ARMOURY_PLANS: readonly string[] = ["keystone"];
/** From the body to the side of the crate. */
export const CRATE_REACH_M = 1.8;
const fail = (message: string): never => {
  throw new SenderError(message);
};

interface PlacedCrate extends ArmouryCrate {
  deck: number;
  wing: StationWing;
  /** Centre and half its footprint, on the wing's grid. */
  at: readonly [number, number];
  half: readonly [number, number];
}
const filled = new Map<string, Map<string, PlacedCrate>>();
export function armouryOf(station: CompiledStation) {
  const { plan } = station,
    key = `${plan.id}@${plan.revision}`;
  let crates = filled.get(key);
  if (!crates) {
    crates = new Map();
    if (ARMOURY_PLANS.includes(plan.id))
      for (const crate of fillArmoury(plan.fixtures)) {
        const f = plan.fixtures.find(({ id }) => id === crate.id)!,
          wing = plan.wings.find(({ id }) => id === f.wing)!,
          [w, d] = stationFixtureSize(f) ?? [0, 0],
          half = f.rotationDeg % 180 ? [d / 2, w / 2] : [w / 2, d / 2];
        crates.set(crate.id, {
          ...crate,
          deck: f.deck,
          wing,
          at: [f.at[0]!, f.at[1]!],
          half: [half[0]!, half[1]!],
        });
      }
    filled.set(key, crates);
  }
  return crates;
}

/** The spot beside a crate that somebody reaches for: just off its nearest
 * side, for the crate itself stands in the way of its middle. */
export function crateSide(crate: PlacedCrate, x: number, y: number) {
  const from = stationToWing(crate.wing, [x, y]);
  const near = from.map((v, i) => {
    const half = crate.half[i]! + 0.05;
    return Math.max(crate.at[i]! - half, Math.min(crate.at[i]! + half, v));
  });
  const [sx, sy] = wingToStation(crate.wing, [near[0]!, near[1]!]);
  return { deck: crate.deck, x: sx, y: sy };
}

export const isTestCopy = (ctx: Pick<Context, "db">, itemId: string) =>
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
        crateSide(crate, place.x, place.y),
        CRATE_REACH_M,
      )
    )
      throw new SenderError("Step up to an armoury crate");
    const entry = crate.entries.find(({ id }) => id === args.entryId);
    if (!entry) throw new SenderError("That is not in this crate");
    const mine = new Set(
      [...ctx.db.armouryCopy.by_character.filter(a.actor.id)].map(
        (c) => ctx.db.inventoryItem.id.find(c.itemId)?.definitionId,
      ),
    );
    const containers: ContainerRow[] = [...a.data.containers] as ContainerRow[],
      items: ItemRow[] = [...a.data.items] as ItemRow[],
      added: ItemRow[] = [],
      storage: ContainerRow[] = [];
    for (const definitionId of entry.items) {
      const stack = a.defs.preview(definitionId).maxStack ?? 1;
      // One of a kind is enough to try it; ammunition comes as often as needed.
      if (stack <= 1 && mine.has(definitionId)) continue;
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
        quantity: stack,
      };
      if (
        d.equipSlot &&
        stack <= 1 &&
        !items.some((i) => i.equipmentSlot === d.equipSlot)
      )
        row.equipmentSlot = d.equipSlot;
      else {
        const carried = containers.filter(
          (c) => c.kind === "grid" && a.carriedContainer(c.id),
        );
        const place = (quantity: number) => {
          const snapshot = {
            items: [...items, { ...row, quantity }],
            containers,
          };
          return carried
            .map((c) =>
              firstInventoryPlacement(
                snapshot,
                a.defs.grid,
                LIQUID_DENSITY_KG_PER_LITRE,
                a.pockets!.id,
                CHARACTER_CARRY_LIMIT_KG,
                id,
                c.id,
              ),
            )
            .find(Boolean);
        };
        // A full stack, or as much of one as the player can carry.
        let spot = place(row.quantity);
        while (!spot && row.quantity > 1)
          spot = place((row.quantity = Math.floor(row.quantity / 2)));
        if (!spot)
          throw new SenderError(
            `No room for ${d.name}. Give test items back, or make room`,
          );
        Object.assign(row, spot);
      }
      items.push(row);
      added.push(row);
      if (d.storage) {
        const box: ContainerRow = {
          id: ctx.newUuidV4().toString(),
          characterId: a.actor.id,
          parentItemId: id,
          kind: "grid",
          name: d.name,
          width: d.storage.width,
          height: d.storage.height,
          maxMassKg: d.storage.maxMassKg,
          capacityLitres: 0,
          amountLitres: 0,
          liquidType: "",
          shipId: a.actor.shipId,
          localX: 0,
          localY: 0,
          carried: false,
        };
        containers.push(box);
        storage.push(box);
      }
    }
    if (!added.length) fail("You already have this to try");
    validateInventory(
      { items, containers },
      a.defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      a.pockets!.id,
      CHARACTER_CARRY_LIMIT_KG,
    );
    for (const box of storage) ctx.db.inventoryContainer.insert(box);
    for (const row of added) {
      ctx.db.inventoryItem.insert(row);
      commitPin(ctx, a.defs, row.id);
      ctx.db.armouryCopy.insert({
        itemId: row.id,
        characterId: a.actor.id,
        owner: a.actor.owner,
        stationId: place.stationId,
      });
    }
  });
}

/** Put every test item back in its crate. */
export function returnTestItems(
  ctx: Context,
  args: { expectedRevision: bigint; operationId: string },
) {
  let whose = "";
  transaction(ctx, args, "armoury-return", [], (a) => {
    whose = a.actor.id;
  });
  // After the receipt: erasing keeps its own books for everybody it touches.
  if (whose) eraseTestItems(ctx, whose);
}

/**
 * Take back what a character took from the crates, wherever it is now, and
 * every test item it holds. A real item inside a test pack is moved out first;
 * when it fits nowhere the pack stays, still marked, until the next time.
 */
export function eraseTestItems(ctx: Context, characterId: string) {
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
function eraseHeld(ctx: Context, holder: string, ids: ReadonlySet<string>) {
  const defs = itemDefinitions(ctx);
  const containers = [...ctx.db.inventoryContainer.by_character.filter(holder)],
    items = [...ctx.db.inventoryItem.by_character.filter(holder)];
  const inside = (id: string) =>
    containers.filter((c) => c.parentItemId === id);
  const going = new Set(ids);
  /** Carried, and not in something that goes away. */
  const stays = (c: ContainerRow, depth = 0): boolean => {
    if (depth > 6) return false;
    if (!c.parentItemId) return c.carried;
    if (going.has(c.parentItemId)) return false;
    const parent = items.find((i) => i.id === c.parentItemId),
      outer = containers.find((o) => o.id === parent?.containerId);
    return (
      !!parent &&
      (!!parent.equipmentSlot || (!!outer && stays(outer, depth + 1)))
    );
  };
  const pockets = containers.find(
    (c) => c.carried && !c.parentItemId && c.kind === "grid",
  );
  for (const id of ids)
    for (const box of inside(id))
      for (const own of items.filter((i) => i.containerId === box.id)) {
        if (ids.has(own.id)) continue;
        const spot =
          pockets &&
          containers
            .filter((c) => c.kind === "grid" && stays(c))
            .map((c) =>
              firstInventoryPlacement(
                { items, containers },
                defs.grid,
                LIQUID_DENSITY_KG_PER_LITRE,
                pockets.id,
                CHARACTER_CARRY_LIMIT_KG,
                own.id,
                c.id,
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
