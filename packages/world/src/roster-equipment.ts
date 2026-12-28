import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import { LEVELS } from "@sidereal/content/progression";
import { levelProgress } from "@sidereal/sim/progression";
import type world from "./index";
import { visibleEquipment } from "./crew-presentation";
import { itemDefinitions } from "./item-definitions";
type Context = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/**
 * What the character screen needs to dress the caller's own roster, including the
 * characters that are not active: `own_inventory_items` covers only the active one.
 * Deliberately absent: item and container UUIDs, quantities, stored or carried
 * contents, and every character of another account.
 */
export const rosterEquipmentProjection = t.row("RosterEquipment", {
  characterId: t.string().primaryKey(),
  /** Equipped slots, the hand included, as `{ slot: definitionId }`, with `hand:look`. */
  equipmentJson: t.string(),
  /** Show the badge without opening the active character's progression view to the roster. */
  level: t.u32(),
});

export function ownRosterEquipment(ctx: Context) {
  const defs = itemDefinitions(ctx);
  return [...ctx.db.character.by_owner.filter(ctx.sender)].map(({ id }) => ({
    characterId: id,
    level: levelProgress(
      Number(ctx.db.characterProgress.characterId.find(id)?.experience ?? 0n),
      LEVELS,
    ).level,
    equipmentJson: JSON.stringify(
      visibleEquipment(
        ctx.db.inventoryItem.by_character.filter(id),
        defs.find,
        ctx.db,
      ),
    ),
  }));
}
