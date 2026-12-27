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
import { isLent, QUEST_ITEM_SOURCE } from "@sidereal/sim/station-shops";
import type world from "./index";
import { isTestCopy, keepTestMark } from "./armoury";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db">;

/** Where these goods come from, if that forbids to pass them on. */
export function restrictedSource({ db }: ReadContext, itemId: string) {
  const source = db.inventoryItemPin?.itemId.find(itemId)?.source;
  return source === QUEST_ITEM_SOURCE || isLent(source) ? source : undefined;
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
