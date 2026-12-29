import { fireLoan } from "./fire-loan";
/**
 * Binding: who may hold an item, and when it becomes theirs for good. The rule of each model and
 * quality is `bindRule` in `@sidereal/content/item-rolls`. This module stays low, so that every path
 * that moves an item may import it.
 */
import {
  SenderError,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { bindRule } from "@sidereal/content/item-rolls";
import { activeCharacterFor } from "./active-character";
import { rollOf } from "./item-gear";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Db = Pick<ReadContext, "db">;

/** The item and everything inside it. */
function heldInside({ db }: Db, itemId: string) {
  const ids = [itemId];
  for (let i = 0; i < ids.length && ids.length <= 512; i++)
    for (const box of db.inventoryContainer?.by_parent_item?.filter(ids[i]!) ??
      [])
      for (const item of db.inventoryItem.by_container.filter(box.id))
        ids.push(item.id);
  return ids;
}
/** The bound items in this one, itself included. */
const boundInside = (ctx: Db, itemId: string) =>
  ctx.db.itemBinding
    ? heldInside(ctx, itemId).flatMap(
        (id) => ctx.db.itemBinding.itemId.find(id) ?? [],
      )
    : [];
/** The character bought this for the money of a faction. It is theirs at once, in every quality. */
export function bindBought(
  ctx: Pick<Context, "db" | "timestamp">,
  characterId: string,
  itemId: string,
) {
  if (ctx.db.itemBinding.itemId.find(itemId)) return;
  ctx.db.itemBinding.insert({
    itemId,
    characterId,
    cause: "purchase",
    boundMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
/** A crate can contain bags of its own, including bound contents. */
export function crateBindings(ctx: Db, containerId: string) {
  return [...ctx.db.inventoryItem.by_container.filter(containerId)].flatMap(
    (item) => boundInside(ctx, item.id),
  );
}

export const holdsBoundItem = (ctx: Db, itemId: string) =>
  boundInside(ctx, itemId).length > 0;

/** Refuse a place where the item would leave its owner: the ground, a belt, someone else's hands. */
export function requireUnbound(ctx: Db, itemId: string) {
  const bound = boundInside(ctx, itemId);
  if (!bound.length) return;
  throw new SenderError(
    bound.some((b) => b.itemId === itemId)
      ? "This item is bound to you. Keep it, store it on your own ship or destroy it"
      : "Something in it is bound to you. Take that out first",
  );
}
/**
 * Refuse to move an item that is bound to another character, or to put one's own bound item where
 * others are at home. `shipId`: the ship that receives it, or empty for the mover's own bags.
 */
export function requireBoundMove(
  ctx: Pick<Context, "db" | "sender">,
  characterId: string,
  itemId: string,
  shipId: string,
) {
  const bound = boundInside(ctx, itemId);
  if (!bound.length) return;
  if (bound.some((b) => b.characterId !== characterId))
    throw new SenderError("This item is bound to another character");
  if (shipId && !ctx.db.ship.id.find(shipId)?.owner.isEqual(ctx.sender))
    requireUnbound(ctx, itemId);
}

function bind(
  ctx: Pick<Context, "db" | "timestamp">,
  characterId: string,
  itemId: string,
  cause: "equip" | "pickup",
) {
  if (
    !ctx.db.itemBinding ||
    ctx.db.itemBinding.itemId.find(itemId) ||
    // A test copy goes back, so it never becomes anyone's.
    ctx.db.armouryCopy?.itemId.find(itemId)
  )
    return;
  const item = ctx.db.inventoryItem.id.find(itemId),
    rule = item && bindRule(item.definitionId, rollOf(ctx.db, item)?.quality);
  // What binds in the hand binds on the body too: it may have been carried before this rule.
  if (rule && (cause === "equip" || rule === "pickup"))
    ctx.db.itemBinding.insert({
      itemId,
      characterId,
      cause,
      boundMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
}
/** The character put this on. */
export const bindWorn = (
  ctx: Pick<Context, "db" | "timestamp">,
  characterId: string,
  itemId: string,
) => bind(ctx, characterId, itemId, "equip");
/** The character took this up, with everything in it. */
export function bindPickedUp(
  ctx: Pick<Context, "db" | "timestamp">,
  characterId: string,
  itemId: string,
) {
  if (!ctx.db.itemBinding) return;
  for (const id of heldInside(ctx, itemId))
    bind(ctx, characterId, id, "pickup");
}
/** Putting it on would bind it, so nothing may do that without being asked. */
export function wouldBind(ctx: Db, item: { id: string; definitionId: string }) {
  return (
    !!ctx.db.itemBinding &&
    !ctx.db.itemBinding.itemId.find(item.id) &&
    !ctx.db.armouryCopy?.itemId.find(item.id) &&
    !!bindRule(item.definitionId, rollOf(ctx.db, item)?.quality)
  );
}

export const itemBindingProjection = t.row("OwnItemBinding", {
  itemId: t.string().primaryKey(),
});
/** What is bound to the character in play. */
export function ownItemBindings(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  return actor
    ? [...ctx.db.itemBinding.by_character.filter(actor.id)]
        .filter((b) => !fireLoan(b.cause))
        .map((b) => ({
          itemId: b.itemId,
        }))
    : [];
}
