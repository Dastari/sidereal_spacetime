/** Pure rules of item effects: which ones an item gets, when they start, and what they do. */
import {
  BURNING,
  EFFECT_FIRST_LEVEL,
  EFFECT_SLOTS,
  EMERGENCY_SHIELD,
  isItemEffect,
  ITEM_EFFECTS,
  type ItemEffect,
} from "@sidereal/content/item-effects";
import {
  uniqueQuality,
  type ItemQuality,
  type RollSource,
} from "@sidereal/content/item-rolls";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import { uniqueEffectOf } from "@sidereal/content/uniques";
import { rollModel } from "./item-rolls";
import { createSeededPrng } from "./salvage";

/** The effects of a rolled item. It draws from the seed of the item, apart from its stats, so the
 * stats of a seed stay what they are. */
export function rollEffects(
  seed: string,
  definitionId: string,
  quality: ItemQuality,
  itemLevel: number,
  source: RollSource,
): ItemEffect[] {
  // A Unique has its own effect at any level, and nothing from the shared list.
  if (uniqueQuality(definitionId)) {
    const own = uniqueEffectOf(definitionId);
    return own ? [own] : [];
  }
  const model = rollModel(definitionId),
    slots = EFFECT_SLOTS[quality] ?? 0;
  // A test copy has its effects at any level, so that they can be tried.
  if (!model || !slots || (itemLevel < EFFECT_FIRST_LEVEL && source !== "test"))
    return [];
  const on = model.slot === "hand" ? "weapon" : "armour",
    pool = (Object.keys(ITEM_EFFECTS) as ItemEffect[]).filter(
      (id) => ITEM_EFFECTS[id].on === on,
    ),
    random = createSeededPrng(seed + ":effects"),
    out: ItemEffect[] = [];
  while (out.length < slots && pool.length)
    out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]!);
  return out;
}
export function readEffects(json: string): ItemEffect[] {
  try {
    const list: unknown = JSON.parse(json);
    return Array.isArray(list)
      ? list.filter(
          (e): e is ItemEffect => typeof e === "string" && isItemEffect(e),
        )
      : [];
  } catch {
    return [];
  }
}

/** Whether a chance for each second comes up on this shot. The seed of the gun is private, so a
 * player cannot work out which shot it will be. */
export function effectStarts(
  chancePerSecond: number,
  weapon: Pick<WeaponDefinition, "cooldownMs">,
  seed: string,
  effect: ItemEffect,
  shotSequence: bigint,
) {
  const chance = 1 - (1 - chancePerSecond) ** (weapon.cooldownMs / 1000);
  return createSeededPrng(`${seed}:${effect}:${shotSequence}`)() < chance;
}
/** What a fire takes at each step, before armour. */
export function burnStep(
  weapon: Pick<WeaponDefinition, "damage" | "pellets" | "cooldownMs">,
) {
  const perSecond =
    (weapon.damage * (weapon.pellets ?? 1) * 1000) / weapon.cooldownMs;
  return (
    Math.min(
      BURNING.maxDamage,
      (perSecond * BURNING.share * BURNING.steps * BURNING.stepMs) / 1000,
    ) / BURNING.steps
  );
}
/** A shield that is up takes the damage first. */
export function absorb(damage: number, shield: number) {
  const taken = Math.max(0, Math.min(damage, shield));
  return { damage: damage - taken, shield: shield - taken };
}
export const raisesShield = (health: number, maxHealth: number) =>
  health > 0 && health < maxHealth * EMERGENCY_SHIELD.below;
