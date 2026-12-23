/**
 * Neckwear used the helmet slot until it got its own (#568). A character who wore some then still
 * has it in the helmet slot, where it no longer fits, so entering the game moves it across.
 */
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { itemDefinitions } from "./item-definitions";
import { recordItemMove } from "./lifecycle";
import {
  legacyInventorySnapshot,
  synchronizeLegacyInventory,
} from "./scoped-inventory-authority";

type Context = ReducerCtx<InferSchema<typeof world>>;

/**
 * Safe to repeat: with nothing left to move it writes nothing. Only the slot changes, never the
 * item, its pin or anything carried, so it needs no room and no carry check. Both slots cannot
 * hold neckwear, because no inventory change is accepted while the old slot does; if they ever
 * did, the item stays where it is.
 */
export function moveWornNeckwear(ctx: Context, characterId: string) {
  const before = legacyInventorySnapshot(ctx, characterId);
  const old = before.items.find((i) => i.equipmentSlot === "helmet");
  if (
    !old ||
    itemDefinitions(ctx).find(old)?.equipSlot !== "neck" ||
    before.items.some((i) => i.equipmentSlot === "neck")
  )
    return;
  const item = { ...old, equipmentSlot: "neck" };
  ctx.db.inventoryItem.id.update(item);
  recordItemMove(ctx, old, item, {
    causationId: `neck-slot-v1:${old.id}`,
    actorId: characterId,
  });
  const state = ctx.db.inventoryState.characterId.find(characterId);
  if (state)
    ctx.db.inventoryState.characterId.update({
      ...state,
      revision: state.revision + 1n,
    });
  synchronizeLegacyInventory(ctx, characterId, before);
}
