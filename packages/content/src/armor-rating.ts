/**
 * How much each worn model protects. A fact of the catalogue, so prices and item levels can read
 * it too; `@sidereal/sim/combat-damage` adds the pieces up and applies them to a hit.
 */
import { characterComponent } from "./character-components";
import { crewArmorPart } from "./crew-armor";
import { crewWardrobeItem, evaRating } from "./crew-wardrobe";
import { INVENTORY_DEFINITIONS } from "./inventory";

/**
 * Provisional per-slot Tier-1 (light) combat mitigation weights for protective armor slots.
 * Non-armor slots (`hand`, `back`, `visor`, `uniform`) carry 0 weight unless an item carries an
 * explicit rated EVA pressure-suit rating (`wardrobe-suit-body`).
 */
export const ARMOR_SLOT_WEIGHTS: Readonly<Record<string, number>> = {
  chest: 0.1,
  helmet: 0.05,
  legs: 0.05,
  shoulders: 0.04,
  boots: 0.03,
  gloves: 0.02,
  belt: 0.01,
};

/** Provisional tier multipliers over `ARMOR_SLOT_WEIGHTS` (T1 light, T2 standard, T3 heavy). */
const ARMOR_TIER_MULTIPLIERS: Readonly<Record<1 | 2 | 3, number>> = {
  1: 1,
  2: 1.75,
  3: 2.3,
};

/** Modest light combat protection granted by rated EVA / pressure hardware (tier 1 * 0.5). */
const EVA_LIGHT_PROTECTION_FACTOR = 0.5;

/**
 * Explicit conservative combat armor tiers for legacy `crew-<id>` (`CHARACTER_COMPONENTS`)
 * armored archetypes. Ordinary flightsuit/command/science/mechanic/engineer attire and all
 * visors/backpacks remain strictly 0.
 */
const LEGACY_ARCHETYPE_ARMOR_TIER: Readonly<Record<string, 1 | 2 | 3>> = {
  marine: 3,
  security: 2,
  recon: 1,
  salvage: 1,
  medic: 1,
};

const LEGACY_ARMORED_COMPONENT_TIER: Readonly<Record<string, 1 | 2 | 3>> = {
  "legacy-armor-expedition-chest": 1,
  "legacy-helmet-explorer-helmet": 1,
  "legacy-helmet-standard-helmet": 1,
};

const INVENTORY_DEFINITION_BY_ID = new Map(
  INVENTORY_DEFINITIONS.map((d) => [d.id, d] as const),
);

const round4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

/** The rating of a crew set piece, from the tier of its archetype. */
function componentRating(id: string, equippedSlot: string): number {
  const component = characterComponent(id);
  if (!component || component.slot !== equippedSlot) return 0;
  const slotWeight = ARMOR_SLOT_WEIGHTS[equippedSlot] ?? 0;
  const tier =
    LEGACY_ARMORED_COMPONENT_TIER[component.id] ??
    LEGACY_ARCHETYPE_ARMOR_TIER[component.archetype];
  if (slotWeight <= 0 || !tier) return 0;
  return round4(slotWeight * ARMOR_TIER_MULTIPLIERS[tier]);
}

/**
 * Resolve a single equipped item's provisional combat damage mitigation rating.
 * Fail-closed: unknown definitions, mismatched/empty slots, ordinary uniforms/clothing,
 * RP accessories (`STUDY_RP_WEARABLES`), backpacks and handhelds always return `0`.
 */
export function armorRatingForDefinition(
  definitionId: string,
  equippedSlot: string,
): number {
  if (!definitionId || !equippedSlot) return 0;
  const def = INVENTORY_DEFINITION_BY_ID.get(definitionId);
  if (!def || def.equipSlot !== equippedSlot) return 0;

  if (def.wardrobeId) {
    const w = crewWardrobeItem(def.wardrobeId);
    if (!w || w.slot !== equippedSlot) return 0;

    // Arsenal pieces protect exactly like the crew piece of their weight class.
    if (w.comparable) return componentRating(w.comparable, equippedSlot);

    const slotWeight = ARMOR_SLOT_WEIGHTS[equippedSlot] ?? 0;

    // 1. Explicit armour-v1 part with tier >= 1 in a protective armor slot.
    //    `tier === 0` (department uniforms, civilian clothing) and non-armor slots (backpacks) yield 0.
    if (w.part && slotWeight > 0) {
      const part = crewArmorPart(w.part);
      if (part && part.slot === equippedSlot && part.tier !== 0) {
        return round4(slotWeight * ARMOR_TIER_MULTIPLIERS[part.tier]);
      }
    }

    // 2. Explicit study armored EVA hardware (e.g. `armor.chest.t3`, `armor.helmet.t2`, `armor.helmet.t1`).
    //    `t0` study clothing has tier 0 and yields strictly 0.
    if (w.study && slotWeight > 0 && w.set) {
      const match = /^armor\.([a-z]+)\.t([1-3])$/.exec(w.study.id);
      if (match && match[1] === equippedSlot) {
        const tier = Number(match[2]) as 1 | 2 | 3;
        return round4(slotWeight * ARMOR_TIER_MULTIPLIERS[tier]);
      }
    }

    // 3. Rated EVA / pressure hardware (never RP wearables or ordinary clothing):
    //    modest light protection equivalent to tier 1 * 0.5 for that slot.
    const rated = !!evaRating(w.id);
    if (rated && equippedSlot === "uniform") {
      return round4(ARMOR_SLOT_WEIGHTS.chest * EVA_LIGHT_PROTECTION_FACTOR);
    }
    if (slotWeight > 0 && rated) {
      return round4(slotWeight * EVA_LIGHT_PROTECTION_FACTOR);
    }

    return 0;
  }

  return def.characterComponentId
    ? componentRating(def.characterComponentId, equippedSlot)
    : 0;
}
