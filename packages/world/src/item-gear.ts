import { LEVELS } from "@sidereal/content/progression";
/**
 * What a character's rolled items do for them: figures, the health limit and the level an item
 * needs. Rolls are made in `./item-rolls`; this module stays low, so that inventory may import it.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import type { ItemStat } from "@sidereal/content/item-rolls";
import { CHARACTER_MAX_HEALTH, freshVitals } from "@sidereal/sim/combat-damage";
import { levelProgress } from "@sidereal/sim/progression";
import {
  gearFigures,
  isItemQuality,
  readStatPoints,
  requiredLevel,
  type ItemRoll,
} from "@sidereal/sim/item-rolls";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Db = Pick<ViewCtx<InferSchema<typeof world>>, "db">["db"];
type RollDb = Partial<Pick<Db, "itemRoll">>;
type GearDb = RollDb & Partial<Pick<Db, "inventoryItem">>;

/** Decode an already-fetched `item_roll` row, or undefined for standard issue. */
export function rollFromRow(
  row:
    | {
        definitionId: string;
        quality: string;
        itemLevel: number;
        statsJson: string;
      }
    | null
    | undefined,
  item: { definitionId: string },
): ItemRoll | undefined {
  return row &&
    row.definitionId === item.definitionId &&
    isItemQuality(row.quality)
    ? {
        quality: row.quality,
        itemLevel: row.itemLevel,
        points: readStatPoints(row.statsJson),
      }
    : undefined;
}
/** The roll of an instance, or undefined for standard issue. */
export function rollOf(
  db: RollDb,
  item: { id: string; definitionId: string },
): ItemRoll | undefined {
  return rollFromRow(db.itemRoll?.itemId.find(item.id), item);
}

const NONE = Object.freeze(gearFigures([]));
/** The figures of everything a character wears and holds, within the limits. */
export function wornFigures(
  db: GearDb,
  characterId: string,
): Readonly<Record<ItemStat, number>> {
  if (!db.itemRoll || !db.inventoryItem?.by_character) return NONE;
  const rolls: ItemRoll[] = [];
  for (const item of db.inventoryItem.by_character.filter(characterId)) {
    const roll = item.equipmentSlot ? rollOf(db, item) : undefined;
    if (roll) rolls.push(roll);
  }
  return rolls.length ? gearFigures(rolls) : NONE;
}

export const characterLevel = (ctx: Pick<Context, "db">, characterId: string) =>
  levelProgress(
    Number(
      ctx.db.characterProgress?.characterId.find(characterId)?.experience ?? 0n,
    ),
    LEVELS,
  ).level;

/** The level this item needs and the character does not have, or 0. */
export function missingItemLevel(
  ctx: Pick<Context, "db">,
  characterId: string,
  item: { id: string; definitionId: string },
) {
  const roll = rollOf(ctx.db, item),
    needed = roll ? requiredLevel(roll.itemLevel) : 0;
  return needed && characterLevel(ctx, characterId) < needed ? needed : 0;
}
/** Refuse an item that is above the character's level. */
export function requireItemLevel(
  ctx: Pick<Context, "db">,
  characterId: string,
  item: { id: string; definitionId: string },
) {
  const needed = missingItemLevel(ctx, characterId, item);
  if (needed) throw new SenderError(`You need level ${needed} to use this`);
}

/** Bring the health limit in line with what the character wears now. Putting an item on never
 * heals; taking it off removes only what is above the new limit. */
export function settleWornHealth(
  ctx: Pick<Context, "db" | "timestamp">,
  characterId: string,
) {
  if (!ctx.db.itemRoll || !ctx.db.characterVitals) return;
  const maxHealth =
      CHARACTER_MAX_HEALTH + wornFigures(ctx.db, characterId).health,
    row = ctx.db.characterVitals.characterId.find(characterId);
  if ((row?.maxHealth ?? CHARACTER_MAX_HEALTH) === maxHealth) return;
  if (row)
    ctx.db.characterVitals.characterId.update({
      ...row,
      maxHealth,
      health: Math.min(row.health, maxHealth),
      // Health that starts to return now must not count the time before the item was on.
      checkpointMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  else
    ctx.db.characterVitals.insert({
      characterId,
      ...freshVitals(ctx.timestamp.microsSinceUnixEpoch),
      maxHealth,
      hitSequence: 0n,
      lastHitDamage: 0,
    });
}
