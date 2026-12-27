/**
 * What a stack is marked with beside its model and grade: lent for the evening, handed out for a
 * job, a test copy, bound to a character. Every path that divides or joins stacks uses this file, so
 * that no path makes ordinary goods of marked ones.
 */
import {
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { stockKind } from "@sidereal/content/shop-economy";
import {
  CRAFTED_ITEM_SOURCE,
  isLent,
  QUEST_ITEM_SOURCE,
  SHOP_ITEM_SOURCE,
} from "@sidereal/sim/station-shops";
import type world from "./index";
import { isTestCopy, keepTestMark } from "./armoury";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

/** Keep the origin that controls trade, sale experience or yard trial credit. */
export function restrictedSource({ db }: ReadContext, itemId: string) {
  const pin = db.inventoryItemPin?.itemId.find(itemId);
  if (!pin) return;
  return keptSource(pin.definitionId, pin.source);
}
/** The origin that keeps goods apart from others of the same kind, if it does. */
export function keptSource(definitionId: string, source: string) {
  // Bulk sales and orders pay XP only for a player's own work. Keep separate
  // stacks for these goods without changing how ordinary ammunition stacks.
  if (source === SHOP_ITEM_SOURCE || source === CRAFTED_ITEM_SOURCE) {
    const kind = stockKind({}, { definitionId });
    if (kind === "metal" || kind === "works") return source;
  }
  return source === QUEST_ITEM_SOURCE || isLent(source) ? source : undefined;
}
/** A stack about to be delivered has no binding or test copy. */
export function deliveryMark(definitionId: string, source: string) {
  const kept = keptSource(definitionId, source);
  return kept ? [kept, "", ""].join("|") : "";
}
/** Stacks join only when this is the same for both. Empty for ordinary goods. */
export function stackMark(ctx: ReadContext, itemId: string) {
  const mark = [
    restrictedSource(ctx, itemId) ?? "",
    ctx.db.itemBinding?.itemId.find(itemId)?.characterId ?? "",
    isTestCopy(ctx, itemId) ? "test" : "",
  ];
  return mark.some(Boolean) ? mark.join("|") : "";
}
/** `toId` was divided from `fromId`: it is bound to the same character, and a test copy if that is one. */
export function keepStackMarks(ctx: Context, fromId: string, toId: string) {
  const binding = ctx.db.itemBinding?.itemId.find(fromId);
  if (binding) ctx.db.itemBinding.insert({ ...binding, itemId: toId });
  keepTestMark(ctx, fromId, toId);
}
/** The stack is gone into another one with the same marks. */
export function forgetStackMarks({ db }: Pick<Context, "db">, itemId: string) {
  if (db.itemBinding?.itemId.find(itemId)) db.itemBinding.itemId.delete(itemId);
  if (db.armouryCopy?.itemId.find(itemId)) db.armouryCopy.itemId.delete(itemId);
}
