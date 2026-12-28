import {
  stockId,
  stockGrade,
  itemKey,
  gradeMark,
} from "@sidereal/content/material-stock";
/**
 * Goods in and out of what a person carries: materials for building, and the hand
 * slots of machines (#699). Used inside an inventory `transaction`, which checks
 * the revision and notes the operation. A change happens as a whole or not at all.
 */
import {
  SenderError,
  type Infer,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { inventoryItem } from "./inventory-tables";
import { LIQUID_DENSITY_KG_PER_LITRE } from "@sidereal/content/inventory";
import type { Bill } from "@sidereal/content/industry-core";
import {
  firstInventoryPlacement,
  validateInventory,
} from "@sidereal/sim/inventory";
import {
  CRAFTED_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";
import { isTestCopy } from "./armoury";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { lotsOf, type Origins } from "./goods-origin";
import type { access } from "./inventory";
import { commitPin } from "./item-definitions";
import { forgetRoll } from "./item-rolls";
import { recordLifecycleEvent } from "./lifecycle";
import { deliveryMark, stackMark } from "./stack-marks";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Access = NonNullable<ReturnType<typeof access>> & { causationId?: string };
type Item = Infer<typeof inventoryItem.rowType>;

/** Marks that say only where goods come from, not that they are lent or bound. The work of the player
 * is the last that others are laid upon. */
const OTHERS = ["", "shop||"],
  ORIGIN_MARKS = [...OTHERS, "crafted||"];
const count = (item: Item) => item.quantity ?? 1;
/** Stacks of these goods that somebody has with them. Test copies are not theirs. */
const stacksOf = (
  ctx: Context,
  a: Access,
  items: readonly Item[],
  id: string,
) =>
  items.filter(
    (item) =>
      itemKey(item) === id &&
      !item.equipmentSlot &&
      a.carriedContainer(item.containerId) &&
      !isTestCopy(ctx, item.id),
  );
export const carriedGoods = (ctx: Context, a: Access, id: string) =>
  stacksOf(ctx, a, a.data.items, id).reduce((sum, i) => sum + count(i), 0);

/** `5 iron ingots and 1 copper cathode` */
export const goodsText = (a: Access, bill: Bill) =>
  Object.entries(bill)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => {
      const name = a.defs.preview(stockId(id)).name.toLowerCase();
      return `${n} ${name}${n === 1 || / ore$/.test(name) ? "" : "s"}${gradeMark(id)}`;
    })
    .join(" and ");

/** Where goods come from: one place for all, one for each kind, or units counted by origin. */
type Sources = string | ((id: string) => string | undefined) | Origins;
interface Planned {
  items: Item[];
  /** The origin of new stacks, and of old ones that change it. */
  sources: Map<string, string | undefined>;
}
/**
 * The items after a change, or undefined when the pack has no room for it. Units of another origin
 * lie on a stack of their own while there is room (#2478). In a full pack they join the others, and
 * such a mixed stack counts as bought or found: bought goods never become the work of the player.
 */
const planned = (ctx: Context, a: Access, change: Bill, from?: Sources) =>
  plannedAs(ctx, a, change, from, false) ??
  plannedAs(ctx, a, change, from, true);
function plannedAs(
  ctx: Context,
  a: Access,
  change: Bill,
  from: Sources | undefined,
  mixed: boolean,
): Planned | undefined {
  let items: Item[] = [...a.data.items];
  const sources: Planned["sources"] = new Map();
  const sourceOf = ({ id }: Item) =>
    sources.has(id)
      ? sources.get(id)
      : ctx.db.inventoryItemPin.itemId.find(id)?.source;
  for (const [id, n] of Object.entries(change)) {
    if (n >= 0) continue;
    let left = -n;
    // Small stacks go first, so that cells come free, and the work of the player last.
    const made = (item: Item) =>
      !mixed && sourceOf(item) === CRAFTED_ITEM_SOURCE ? 1 : 0;
    for (const item of stacksOf(ctx, a, items, id).sort(
      (x, y) => made(x) - made(y) || count(x) - count(y),
    )) {
      const taken = Math.min(left, count(item));
      left -= taken;
      items = items.flatMap((other) =>
        other.id !== item.id
          ? other
          : taken < count(item)
            ? { ...item, quantity: count(item) - taken }
            : [],
      );
    }
    if (left)
      throw new SenderError(`You need ${goodsText(a, { [id]: left })} more`);
  }
  const pack = items.find((i) => i.equipmentSlot === "back");
  const grid = a.data.containers.find(
    (c) => !!pack && c.parentItemId === pack.id && c.kind === "grid",
  );
  const targets = [grid, a.pockets!].filter((c) => !!c).map((c) => c.id);
  for (const [id, n] of Object.entries(change)) {
    if (n <= 0) continue;
    const { maxStack = 1 } = a.defs.preview(stockId(id));
    const probe = ctx.newUuidV4().toString();
    a.defs.stage(probe, stockId(id));
    const { itemRevision } = a.defs.pin({
      id: probe,
      definitionId: stockId(id),
    });
    const lots =
      typeof from === "object"
        ? lotsOf(id, n, from)
        : [
            {
              source: typeof from === "function" ? from(id) : from,
              quantity: n,
            },
          ];
    for (const { source, quantity } of lots) {
      let left = quantity;
      const mark = deliveryMark(stockId(id), source ?? "");
      const markOf = (item: Item) =>
        sources.has(item.id)
          ? deliveryMark(item.definitionId, sources.get(item.id) ?? "")
          : stackMark(ctx, item.id);
      for (const marks of mixed ? [[mark], OTHERS, ORIGIN_MARKS] : [[mark]]) {
        const open = new Set(stacksOf(ctx, a, items, id).map((i) => i.id));
        items = items.map((item) => {
          if (
            !left ||
            !open.has(item.id) ||
            !targets.includes(item.containerId) ||
            count(item) >= maxStack ||
            a.defs.pin(item).itemRevision !== itemRevision ||
            !marks.includes(markOf(item))
          )
            return item;
          const add = Math.min(left, maxStack - count(item));
          left -= add;
          const old = sourceOf(item);
          if (markOf(item) !== mark) {
            if (old === CRAFTED_ITEM_SOURCE || source === SHOP_ITEM_SOURCE)
              sources.set(item.id, source);
          } else if (source === CRAFTED_ITEM_SOURCE && old !== source)
            sources.set(item.id, source);
          return { ...item, quantity: count(item) + add };
        });
      }
      while (left > 0) {
        const itemId = ctx.newUuidV4().toString();
        a.defs.stage(itemId, stockId(id));
        const candidate: Item = {
          id: itemId,
          characterId: a.actor.id,
          definitionId: stockId(id),
          containerId: "",
          equipmentSlot: "",
          x: 0,
          y: 0,
          rotated: false,
          quantity: Math.min(left, maxStack),
          grade: stockGrade(id),
        };
        let spot: ReturnType<typeof firstInventoryPlacement>;
        for (const containerId of targets) {
          spot = firstInventoryPlacement(
            { items: [...items, candidate], containers: a.data.containers },
            a.defs.grid,
            LIQUID_DENSITY_KG_PER_LITRE,
            a.pockets!.id,
            a.carryLimitKg,
            itemId,
            containerId,
          );
          if (spot) break;
        }
        if (!spot) return undefined;
        items.push({ ...candidate, ...spot });
        sources.set(itemId, source);
        left -= candidate.quantity!;
      }
    }
  }
  try {
    validateInventory(
      { items, containers: a.data.containers },
      a.defs.grid,
      LIQUID_DENSITY_KG_PER_LITRE,
      a.pockets!.id,
      a.carryLimitKg,
    );
  } catch {
    return undefined;
  }
  return { items, sources };
}

/** The most of these goods that fit, kind by kind. Goods below zero go out first. */
export function packTakes(ctx: Context, a: Access, goods: Bill): Bill {
  const taken: Bill = Object.fromEntries(
    Object.entries(goods).filter(([, n]) => n < 0),
  );
  for (const [id, n] of Object.entries(goods)) {
    if (n <= 0) continue;
    const fit = (units: number) => !!planned(ctx, a, { ...taken, [id]: units });
    let [fits, tooMany] = fit(n) ? [n, n] : [0, n];
    while (tooMany - fits > 1) {
      const half = Math.floor((fits + tooMany) / 2);
      if (fit(half)) fits = half;
      else tooMany = half;
    }
    if (fits) taken[id] = fits;
  }
  return taken;
}

const noRoom = (a: Access, change: Bill) =>
  new SenderError(
    `Your pack has no room for ${goodsText(a, change)}: it is full or too heavy`,
  );
/** Refuses what `changePack` would refuse, and changes nothing. */
export function checkPack(ctx: Context, a: Access, change: Bill) {
  if (!planned(ctx, a, change)) throw noRoom(a, change);
}
/** Add goods (above zero) to a pack and take goods (below zero) out of it. `from` says where they come from. */
export function changePack(
  ctx: Context,
  a: Access,
  change: Bill,
  reason: string,
  from?: Sources,
) {
  const plan = planned(ctx, a, change, from);
  if (!plan) throw noRoom(a, change);
  const { items, sources } = plan;
  const cause = {
    causationId: a.causationId ?? `${reason}:${a.actor.id}`,
    actorId: a.actor.id,
  };
  const ref = (item: Item) => ({
    objectId: item.id,
    objectKind: "item" as const,
    definitionRef: item.definitionId,
    frameId: item.containerId,
  });
  const now = new Map(items.map((item) => [item.id, item]));
  const before = new Set<string>();
  for (const old of a.data.items) {
    before.add(old.id);
    const item = now.get(old.id);
    if (!item) {
      ctx.db.inventoryItem.id.delete(old.id);
      ctx.db.inventoryItemPin.itemId.delete(old.id);
      forgetRoll(ctx, old.id);
      for (const h of [
        ...ctx.db.inventoryHotbar.by_character.filter(a.actor.id),
      ])
        if (h.itemId === old.id)
          ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
      recordLifecycleEvent(ctx, ref(old), "object.destroyed", cause, {
        reason,
      });
    } else if (count(item) !== count(old)) {
      ctx.db.inventoryItem.id.update(item);
      const pin =
        sources.has(item.id) && ctx.db.inventoryItemPin.itemId.find(item.id);
      if (pin)
        ctx.db.inventoryItemPin.itemId.update({
          ...pin,
          source: sources.get(item.id) ?? "created",
        });
      recordLifecycleEvent(ctx, ref(item), "object.updated", cause, {
        quantity: count(item),
        reason,
      });
    }
  }
  for (const item of items) {
    if (before.has(item.id)) continue;
    ctx.db.inventoryItem.insert(item);
    commitPin(ctx, a.defs, item.id, sources.get(item.id));
    recordLifecycleEvent(ctx, ref(item), "object.created", cause, {
      reason,
      quantity: count(item),
    });
  }
  markShipFlightDirty(ctx, a.actor.shipId);
}
