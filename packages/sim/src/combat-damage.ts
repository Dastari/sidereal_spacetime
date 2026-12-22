/**
 * Pure rules for handheld weapon damage (authority helpers; the world adapter commits rows).
 *
 * - Characters have health. At zero they die (owner decision 2026-09-28: "Death, die and respawn,
 *   no loss of inventory yet."). A dead character cannot walk, aim, fire, pilot or interact; after
 *   `RESPAWN_MICROS` the server respawns them with full health (the world adapter picks the place).
 *   Dying never drops or removes inventory; loot is not in scope.
 * - Ship components take `max(0, damage - armor)` per hit against their catalogue hp (armor is
 *   the catalogue's flat per-hit reduction). Their damage state and performance come from the
 *   catalogue's `damageStates` table (pristine / scuffed / damaged / destroyed).
 * - Friendly fire is on (owner decision 2026-09-28): crewmates and your own ship take damage.
 *
 * All numbers here are provisional lab values, not approved balance.
 */
import {
  buildShipComponentCatalog,
  SHIP_COMPONENT_CATALOG_REVISION,
  SHIP_COMPONENT_CATALOG_REVISIONS,
} from "@sidereal/content/ship-components-source";
import { characterComponent } from "@sidereal/content/character-components";
import { crewArmorPart } from "@sidereal/content/crew-armor";
import { crewWardrobeItem, evaRating } from "@sidereal/content/crew-wardrobe";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import {
  weaponCalibre,
  type WeaponCalibreSpec,
} from "@sidereal/content/weapon-ammunition";
import { beamDirection } from "./prefab-beam";
import { catalogBaseRevision } from "./component-catalogs";

export const CHARACTER_MAX_HEALTH = 100;
/** A dead character respawns automatically this long after dying. */
export const RESPAWN_MICROS = 8_000_000n;
/** Health regenerates only after this long without taking damage. */
export const REGEN_DELAY_MICROS = 5_000_000n;
export const REGEN_PER_SECOND = 2;
/** Planar body radius of a character for beam hits (the walking capsule radius). */
export const CHARACTER_HIT_RADIUS_M = 0.3;

/**
 * Provisional lab balance: maximum combat damage mitigation from equipped armor (strict 60% cap).
 * Follows the Sidereal wardrobe contract: ordinary appearance grants no protection; explicit
 * equipment ratings describe protection only.
 */
export const MAX_CHARACTER_ARMOR_MITIGATION = 0.6;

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

export interface EquippedArmorItem {
  definitionId: string;
  equipmentSlot: string;
}

export interface CharacterArmorMitigation {
  /** Clamped total combat damage mitigation fraction in `[0, MAX_CHARACTER_ARMOR_MITIGATION]`. */
  mitigation: number;
  /** Number of distinct equipped slots contributing positive combat mitigation. */
  pieces: number;
}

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

/**
 * Deterministic total combat damage mitigation across equipped items.
 * Fail-closed: deduplicates by `equipmentSlot` (at most one piece per slot counts),
 * sums positive slot ratings, clamps to `[0, MAX_CHARACTER_ARMOR_MITIGATION]`, and rounds to 4 decimals.
 * `rolled` is the armour stat of the worn items, as a fraction; the same limit holds for the sum.
 */
export function characterArmorMitigation(
  equipped: Iterable<EquippedArmorItem>,
  rolled = 0,
): CharacterArmorMitigation {
  const seenSlots = new Set<string>();
  let total = 0;
  let pieces = 0;
  for (const item of equipped) {
    if (!item.equipmentSlot || seenSlots.has(item.equipmentSlot)) continue;
    seenSlots.add(item.equipmentSlot);
    const rating = armorRatingForDefinition(
      item.definitionId,
      item.equipmentSlot,
    );
    if (rating > 0) {
      total += rating;
      pieces++;
    }
  }
  const mitigation = round4(
    Math.max(0, Math.min(MAX_CHARACTER_ARMOR_MITIGATION, total + rolled)),
  );
  return { mitigation, pieces };
}

/**
 * Apply armor mitigation fraction to raw combat damage, adjusted by optional calibre penetration.
 * Validates finite non-negative `rawDamage`, clamps `mitigation` to
 * `[0, MAX_CHARACTER_ARMOR_MITIGATION]` and `armorPenetration` to `[0, 1]`, and returns
 * `rawDamage * (1 - mitigation * (1 - armorPenetration))` rounded to 4 decimals.
 */
export function mitigateCharacterDamage(
  rawDamage: number,
  mitigation: number,
  armorPenetration = 0,
): number {
  if (!finite(rawDamage)) throw Error("Invalid damage");
  if (rawDamage === 0) return 0;
  const clamped = Number.isFinite(mitigation)
    ? Math.max(0, Math.min(MAX_CHARACTER_ARMOR_MITIGATION, mitigation))
    : 0;
  if (clamped === 0) return rawDamage;
  const pen = Number.isFinite(armorPenetration)
    ? Math.max(0, Math.min(1, armorPenetration))
    : 0;
  const effectiveMitigation = clamped * (1 - pen);
  if (effectiveMitigation === 0) return rawDamage;
  return round4(rawDamage * (1 - effectiveMitigation));
}

/** Resolve fictional calibre armour interaction stats for a weapon definition ID. */
export function calibreBallisticsForWeapon(
  weaponDefinitionId: string,
): WeaponCalibreSpec | undefined {
  return weaponCalibre(weaponDefinitionId);
}

/** Stored `character_vitals.state`. Rows written before 2026-09-28 death may still say
 * "downed"; readers treat that as dead (see `conditionOf`). */
export type CharacterCondition = "active" | "dead";
export const conditionOf = (state: string): CharacterCondition =>
  state === "dead" || state === "downed" ? "dead" : "active";
export interface CharacterVitals {
  health: number;
  maxHealth: number;
  state: CharacterCondition;
  /** Last time damage was taken (regen delay start). */
  lastDamageMicros: bigint;
  /** Dead characters respawn at this time; 0 while active. (Stored column name predates death.) */
  downedUntilMicros: bigint;
  /** Health was last settled at this time. */
  checkpointMicros: bigint;
}

export const freshVitals = (now: bigint): CharacterVitals => ({
  health: CHARACTER_MAX_HEALTH,
  maxHealth: CHARACTER_MAX_HEALTH,
  state: "active",
  lastDamageMicros: 0n,
  downedUntilMicros: 0n,
  checkpointMicros: now,
});

const finite = (v: number) => Number.isFinite(v) && v >= 0;

/** Settle regeneration up to `now`. Pure; never lowers health. The dead stay dead here: respawn
 * moves the body, so the world adapter commits it (`respawnedVitals`). */
export function settledVitals(
  v: CharacterVitals,
  now: bigint,
  perSecond = REGEN_PER_SECOND,
): CharacterVitals {
  if (!finite(v.health) || !(v.maxHealth > 0)) throw Error("Invalid vitals");
  if (v.state === "dead") return v;
  if (v.health >= v.maxHealth) return { ...v, checkpointMicros: now };
  const regenFrom =
    v.checkpointMicros > v.lastDamageMicros + REGEN_DELAY_MICROS
      ? v.checkpointMicros
      : v.lastDamageMicros + REGEN_DELAY_MICROS;
  if (now <= regenFrom) return v;
  return {
    ...v,
    health: Math.min(
      v.maxHealth,
      v.health + (Number(now - regenFrom) / 1e6) * perSecond,
    ),
    checkpointMicros: now,
  };
}

export interface CharacterHitResult {
  vitals: CharacterVitals;
  /** Health actually removed. */
  applied: number;
  /** This hit killed the character. */
  killed: boolean;
}

export interface CharacterHealResult {
  vitals: CharacterVitals;
  /** Health actually restored. */
  applied: number;
}

/** Restore health at `now`. Settles passive regeneration first; rejects dead,
 * already-full, or non-positive amounts, and clamps at `maxHealth`. */
export function healCharacter(
  before: CharacterVitals,
  amount: number,
  now: bigint,
): CharacterHealResult {
  if (!Number.isFinite(amount) || amount <= 0)
    throw Error("Invalid heal amount");
  const v = settledVitals(before, now);
  if (v.state === "dead") throw Error("Cannot heal a dead character");
  if (v.health >= v.maxHealth) throw Error("Health is already full");
  const health = Math.min(v.maxHealth, v.health + amount);
  return {
    vitals: {
      ...v,
      health,
      checkpointMicros: now,
    },
    applied: health - v.health,
  };
}

/** Apply a hit at `now`. A dead character takes no further damage. */
export function hitCharacter(
  before: CharacterVitals,
  damage: number,
  now: bigint,
): CharacterHitResult {
  if (!finite(damage)) throw Error("Invalid damage");
  const v = settledVitals(before, now);
  if (v.state === "dead" || damage === 0)
    return { vitals: v, applied: 0, killed: false };
  const health = Math.max(0, v.health - damage);
  const applied = v.health - health;
  const killed = health <= 0;
  return {
    vitals: {
      ...v,
      health,
      state: killed ? "dead" : "active",
      lastDamageMicros: now,
      downedUntilMicros: killed ? now + RESPAWN_MICROS : 0n,
      checkpointMicros: now,
    },
    applied,
    killed,
  };
}

/** A dead character is due to respawn at `now`. */
export const respawnDue = (v: CharacterVitals, now: bigint) =>
  v.state === "dead" && now >= v.downedUntilMicros;

/** Vitals after a respawn at `now`: alive at full health, no pending regeneration. */
export const respawnedVitals = (
  v: CharacterVitals,
  now: bigint,
): CharacterVitals => ({
  ...v,
  health: v.maxHealth,
  state: "active",
  downedUntilMicros: 0n,
  lastDamageMicros: 0n,
  checkpointMicros: now,
});

export interface DamageStateRule {
  state: string;
  minHpFraction: number;
  performance: number;
}

/** Catalogue damage states, ordered best first (`ship-components.v1.json` `damageStates`). */
export function componentDamageState(
  hp: number,
  maxHp: number,
  rules: readonly DamageStateRule[],
): { state: string; performance: number } {
  if (!finite(hp) || !(maxHp > 0) || !rules.length)
    throw Error("Invalid component integrity");
  const fraction = Math.min(1, hp / maxHp);
  if (hp <= 0) {
    const last = rules[rules.length - 1];
    return { state: last.state, performance: last.performance };
  }
  const rule = [...rules]
    .sort((a, b) => b.minHpFraction - a.minHpFraction)
    .find((r) => r.minHpFraction > 0 && fraction >= r.minHpFraction);
  const fallback = rules.filter((r) => r.minHpFraction > 0).at(-1)!;
  const chosen = rule ?? fallback;
  return { state: chosen.state, performance: chosen.performance };
}

const damageStateCache = new Map<number, readonly DamageStateRule[]>();
/** The damage-state table of a prefab's component catalogue revision (`ship-components-v1@N`). */
export function catalogDamageStates(
  catalogRevision?: string,
): readonly DamageStateRule[] {
  // Damage states are catalogue-wide: a registry-composed pin uses its base revision's table.
  const revision = catalogRevision
    ? catalogBaseRevision(catalogRevision)
    : SHIP_COMPONENT_CATALOG_REVISION;
  if (
    !(SHIP_COMPONENT_CATALOG_REVISIONS as readonly number[]).includes(revision)
  )
    throw Error("Unknown component catalogue revision");
  let rules = damageStateCache.get(revision);
  if (!rules) {
    rules = buildShipComponentCatalog(
      revision as (typeof SHIP_COMPONENT_CATALOG_REVISIONS)[number],
    ).damageStates;
    damageStateCache.set(revision, rules);
  }
  return rules;
}

/**
 * Damage a component takes from one hit: catalogue armor is a flat per-hit reduction scaled by
 * the weapon calibre's `componentArmorMultiplier` (default `1`).
 */
export function componentHitDamage(
  damage: number,
  armor: number,
  armorMultiplier = 1,
): number {
  if (!finite(damage) || !finite(armor)) throw Error("Invalid damage");
  const mult =
    Number.isFinite(armorMultiplier) && armorMultiplier >= 0
      ? armorMultiplier
      : 1;
  return Math.max(0, round4(damage - armor * mult));
}

/**
 * Fraction to queue on the IFCS damage path so a fitting's availability drops from `current` to
 * `target` (the damage producer multiplies availability by `1 - loss`). Undefined when no
 * reduction is needed (damage never repairs a fitting).
 */
export function availabilityLoss(
  current: number,
  target: number,
): number | undefined {
  if (!(current > 0) || !(target >= 0) || target >= current) return;
  return target <= 0 ? 1 : 1 - target / current;
}

export interface CharacterTarget {
  id: string;
  x: number;
  y: number;
}

/**
 * First character body a planar beam reaches before `maxDistanceM` (a disc of
 * `CHARACTER_HIT_RADIUS_M` around each character). Bodies the origin is inside are skipped, so a
 * shooter never hits itself with its own muzzle.
 */
export function castCharacterBeam(
  origin: readonly [number, number],
  angle: number,
  maxDistanceM: number,
  targets: readonly CharacterTarget[],
  radiusM = CHARACTER_HIT_RADIUS_M,
): { id: string; distanceM: number; point: [number, number] } | undefined {
  if (
    ![origin[0], origin[1], angle, maxDistanceM, radiusM].every(Number.isFinite)
  )
    throw Error("Invalid beam");
  const d = beamDirection(angle);
  let best: { id: string; t: number } | undefined;
  for (const target of [...targets].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )) {
    const ox = origin[0] - target.x;
    const oy = origin[1] - target.y;
    const c = ox * ox + oy * oy - radiusM * radiusM;
    if (c <= 0) continue;
    const b = ox * d[0] + oy * d[1];
    const disc = b * b - c;
    if (disc < 0) continue;
    const t = -b - Math.sqrt(disc);
    if (t < 0 || t > maxDistanceM) continue;
    if (!best || t < best.t) best = { id: target.id, t };
  }
  if (!best) return;
  const r = (n: number) => Math.round(n * 1e6) / 1e6 + 0;
  return {
    id: best.id,
    distanceM: r(best.t),
    point: [r(origin[0] + d[0] * best.t), r(origin[1] + d[1] * best.t)],
  };
}

export interface PowerDevice {
  mountId: string;
  generationKw: number;
  activeKw: number;
  /** Has a flight fitting (drive, RCS, flight computer): draws from the ship's generation. */
  fitted: boolean;
}

/**
 * Share of their rated draw that power-fed flight fittings still receive after generator damage
 * (provisional rule, 2026-09-28): remaining generation (each generator's rated output times its
 * damage-state performance) divided by the fitted devices' rated active draw, capped at 1. A ship
 * with no rated generation, or no fitted draw, is not power-limited by this rule.
 */
export function prefabPowerFactor(
  devices: readonly PowerDevice[],
  performance: (mountId: string) => number,
): number {
  let rated = 0,
    available = 0,
    draw = 0;
  for (const d of devices) {
    rated += d.generationKw;
    available +=
      d.generationKw * Math.max(0, Math.min(1, performance(d.mountId)));
    if (d.fitted) draw += d.activeKw;
  }
  if (!(rated > 0) || !(draw > 0)) return 1;
  return Math.min(1, available / draw);
}

/** Local heading is counterclockwise from the nose (+Y). A sector straddles
 * each cardinal or diagonal axis, including the bearing wrap at the nose. */
export const SHIELD_SECTORS = 8;
export const SHIELD_OFFSET_M = 0.45;
export function shieldSectorOf([x, y]: readonly [number, number]) {
  return (
    (Math.round((Math.atan2(-x, y) * SHIELD_SECTORS) / (Math.PI * 2)) +
      SHIELD_SECTORS) %
    SHIELD_SECTORS
  );
}

/** The shield charge cost differs from raw weapon damage. Return only the
 * surviving payload to component armour. Interference has no HP damage path. */
export function shieldResponse(damage: number, kind: string, chargeHp: number) {
  if (
    !Number.isFinite(damage) ||
    !Number.isFinite(chargeHp) ||
    damage < 0 ||
    chargeHp < 0
  )
    throw Error("Invalid shield strike");
  const interference = kind === "emp" || kind === "distortion";
  const bypass =
    kind === "kinetic" || kind === "ballistic"
      ? 0.25
      : kind === "physical"
        ? 0.15
        : 0;
  const cost =
    kind === "pdc"
      ? 0.12
      : kind === "flak"
        ? 0.2
        : interference
          ? 2
          : kind === "plasma"
            ? 1.25
            : kind === "explosive"
              ? 0.8
              : kind === "thermal" || kind === "laser" || kind === "energy"
                ? 1.5
                : 1;
  const wanted = damage * (1 - bypass) * cost;
  const drained = Math.min(wanted, chargeHp);
  const absorbed = drained === wanted ? damage * (1 - bypass) : drained / cost;
  const residual = Math.max(0, damage - absorbed);
  return {
    drained,
    absorbed,
    physical: interference ? 0 : residual,
    disruptionMicros:
      interference && residual > 0
        ? BigInt(Math.round(Math.min(8, 1 + residual / 20) * 1e6))
        : 0n,
  };
}
