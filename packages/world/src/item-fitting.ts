/** Items that go onto something else, such as a silencer onto a gun: while fitted they have no item row. */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  CHARACTER_CARRY_LIMIT_KG,
  LIQUID_DENSITY_KG_PER_LITRE,
} from "@sidereal/content/inventory";
import {
  automaticStorage,
  firstInventoryPlacement,
} from "@sidereal/sim/inventory";
import type { transaction } from "./inventory";
import { commitPin } from "./item-definitions";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Access = Parameters<Parameters<typeof transaction>[4]>[0];

/** The item leaves the bags. The caller keeps its id and returned pin source. */
export function detachCarried(
  ctx: Context,
  characterId: string,
  itemId: string,
): string {
  const source = ctx.db.inventoryItemPin.itemId.find(itemId)?.source ?? "";
  ctx.db.inventoryItem.id.delete(itemId);
  ctx.db.inventoryItemPin.itemId.delete(itemId);
  for (const h of [...ctx.db.inventoryHotbar.by_character.filter(characterId)])
    if (h.itemId === itemId)
      ctx.db.inventoryHotbar.id.update({ ...h, itemId: "" });
  return source;
}

/** The same item comes back into the bags, or nothing happens at all. Gives the container. */
export function returnToBags(
  ctx: Context,
  a: Access,
  id: string,
  definitionId: string,
  what: string,
  source?: string,
): string {
  a.defs.stage(id, definitionId);
  const loose = {
    id,
    characterId: a.actor.id,
    definitionId,
    containerId: "",
    equipmentSlot: "",
    x: 0,
    y: 0,
    rotated: false,
    quantity: 1,
  };
  const spot = automaticStorage(a.data, a.pockets!.id)
    .map((containerId) =>
      firstInventoryPlacement(
        { ...a.data, items: [...a.data.items, loose] },
        a.defs.grid,
        LIQUID_DENSITY_KG_PER_LITRE,
        a.pockets!.id,
        CHARACTER_CARRY_LIMIT_KG,
        id,
        containerId,
      ),
    )
    .find(Boolean);
  if (!spot) throw new SenderError(`No room in your bags for the ${what}`);
  ctx.db.inventoryItem.insert({ ...loose, ...spot });
  commitPin(ctx, a.defs, id, source || undefined);
  return spot.containerId;
}
