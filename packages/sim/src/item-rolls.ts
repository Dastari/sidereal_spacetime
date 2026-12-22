/**
 * Pure rules of rolled items: what a model can roll, the roll itself, and what the points are worth.
 * The numbers are in `@sidereal/content/item-rolls`. Only the server rolls; the client uses the
 * same functions to show an item it already has.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  ITEM_LEVELS,
  ITEM_QUALITIES,
  ITEM_STATS,
  LINE_SPREAD,
  MAGAZINE_MIN_SHOTS,
  QUALITY_BUDGET,
  QUALITY_ODDS,
  SLOT_SHARE,
  uniqueQuality,
  WEIGHT_FIRST_LEVEL,
  type ItemQuality,
  type ItemStat,
  type RollSource,
} from "@sidereal/content/item-rolls";
import { INVENTORY_DEFINITIONS } from "@sidereal/content/inventory";
import {
  LAB_WEAPONS,
  weaponMode,
  type WeaponDefinition,
} from "@sidereal/content/weapons";
import { weaponMaxWholeShots } from "@sidereal/content/weapon-ammunition";
import { armorRatingForDefinition, ARMOR_SLOT_WEIGHTS } from "./combat-damage";
import { createSeededPrng } from "./salvage";

export type StatPoints = Partial<Record<ItemStat, number>>;
/** What a roll adds to its model. */
export interface ItemRoll {
  readonly quality: ItemQuality;
  readonly itemLevel: number;
  readonly points: StatPoints;
}
export interface RollModel {
  readonly slot: string;
  readonly main: ItemStat;
  /** The secondary stats this model can get. */
  readonly pool: readonly ItemStat[];
  readonly firstLevel: number;
}

const DEFINITIONS = new Map(INVENTORY_DEFINITIONS.map((d) => [d.id, d]));
const models = new Map<string, RollModel | undefined>();
/** What a model can roll, or undefined when it cannot: stacks and tools without rules. */
function anyModel(definitionId: string) {
  if (!models.has(definitionId)) models.set(definitionId, model(definitionId));
  return models.get(definitionId);
}
/** The same without the Uniques: they are never drawn. */
export const rollModel = (definitionId: string): RollModel | undefined =>
  uniqueQuality(definitionId) ? undefined : anyModel(definitionId);
/** A Unique that can have stats: one that is worn, or a gun. */
export const uniqueModel = (definitionId: string): RollModel | undefined =>
  uniqueQuality(definitionId) ? anyModel(definitionId) : undefined;
function model(definitionId: string): RollModel | undefined {
  const d = DEFINITIONS.get(definitionId),
    slot = d?.equipSlot;
  if (!d || !slot || (d.maxStack ?? 1) > 1 || !Object.hasOwn(SLOT_SHARE, slot))
    return;
  if (slot === "hand") {
    const w = LAB_WEAPONS[definitionId];
    if (!w || weaponMode(w) === "thrown") return;
    const pool: ItemStat[] = ["health", "recovery", "medicine", "stun"];
    if (w.reloadMs) {
      pool.push("reload");
      if (weaponMaxWholeShots(w.capacity, w.shotCost) >= MAGAZINE_MIN_SHOTS)
        pool.push("magazine");
    }
    return { slot, main: "damage", pool, firstLevel: 1 };
  }
  if (!d.wardrobeId && !d.characterComponentId) return;
  const rating = armorRatingForDefinition(definitionId, slot),
    tier = rating / (ARMOR_SLOT_WEIGHTS[slot] || 1),
    weight =
      rating <= 0
        ? "none"
        : tier < 1.5
          ? "light"
          : tier < 2
            ? "medium"
            : "heavy";
  return {
    slot,
    main: "health",
    // A full heavy set already stands at the armour limit: more would do nothing.
    pool: [
      ...(weight === "light" || weight === "medium"
        ? (["armour"] as const)
        : []),
      "recovery",
      "medicine",
      "stun",
      "blast",
    ],
    firstLevel: WEIGHT_FIRST_LEVEL[weight],
  };
}

export const requiredLevel = (itemLevel: number) =>
  Math.min(ITEM_LEVELS.maxRequired, itemLevel);
/** The level an item gets: whole, within bounds, and not below its weight class. */
export const settledItemLevel = (
  m: RollModel,
  level: number,
  source: RollSource,
) =>
  Math.max(
    // A test copy is always one that its taker can try on.
    source === "test" ? 1 : m.firstLevel,
    Math.min(ITEM_LEVELS.max, Math.max(1, Math.floor(level) || 1)),
  );

export function rollQuality(unit: number, source: RollSource): ItemQuality {
  const odds = QUALITY_ODDS[source];
  let left = unit * ITEM_QUALITIES.reduce((sum, q) => sum + odds[q], 0);
  for (const q of ITEM_QUALITIES) if ((left -= odds[q]) < 0) return q;
  return "common";
}

const cents = (n: number) => Math.round(n * 100) / 100;
/** The whole roll of one item. The same seed always gives the same item. */
export function rollItem(
  seed: string,
  definitionId: string,
  level: number,
  source: RollSource,
  quality?: ItemQuality,
): ItemRoll | undefined {
  const m = rollModel(definitionId);
  return m && drawItem(m, seed, level, source, quality);
}
/** A Unique has one design, so every copy has the same stats. Only the level of its source counts. */
export function uniqueItem(
  definitionId: string,
  level: number,
  source: RollSource,
): ItemRoll | undefined {
  const m = uniqueModel(definitionId);
  return (
    m &&
    drawItem(
      m,
      "unique:" + definitionId,
      level,
      source,
      uniqueQuality(definitionId),
    )
  );
}
function drawItem(
  m: RollModel,
  seed: string,
  level: number,
  source: RollSource,
  quality?: ItemQuality,
): ItemRoll {
  const next = createSeededPrng(seed),
    drawn = rollQuality(next(), source);
  const q = quality ?? drawn,
    itemLevel = settledItemLevel(m, level, source),
    budget = QUALITY_BUDGET[q],
    base = SLOT_SHARE[m.slot] * (ITEM_LEVELS.basePoints + itemLevel);
  const pool = [...m.pool],
    picked: ItemStat[] = [];
  while (picked.length < budget.lines && pool.length)
    picked.push(...pool.splice(Math.floor(next() * pool.length), 1));
  const weights = picked.map(() => 1 + (next() * 2 - 1) * LINE_SPREAD),
    whole = weights.reduce((a, b) => a + b, 0),
    share = base * budget.line * budget.lines;
  const points: StatPoints = { [m.main]: cents(base * budget.main) };
  picked.forEach((stat, i) => {
    points[stat] = cents((share * weights[i]) / whole);
  });
  return { quality: q, itemLevel, points };
}

/** What points buy, in the unit of the stat, to one decimal: what the card shows is what counts. */
export const statFigure = (stat: ItemStat, points: number) =>
  Math.round((points / ITEM_STATS[stat].price) * 10) / 10;

/** The figures of everything a character wears and holds, each within its limit. */
export function gearFigures(
  rolls: Iterable<Pick<ItemRoll, "points">>,
): Record<ItemStat, number> {
  const sum = Object.fromEntries(
    Object.keys(ITEM_STATS).map((s) => [s, 0]),
  ) as Record<ItemStat, number>;
  for (const { points } of rolls)
    for (const stat of Object.keys(ITEM_STATS) as ItemStat[])
      sum[stat] += statFigure(stat, points[stat] ?? 0);
  for (const stat of Object.keys(ITEM_STATS) as ItemStat[])
    sum[stat] = Math.min(
      ITEM_STATS[stat].limit,
      Math.round(sum[stat] * 10) / 10,
    );
  return sum;
}

/** The rules of a weapon with its roll. Everything that reads a weapon gets these. */
export function rolledWeapon(
  w: WeaponDefinition,
  roll: Pick<ItemRoll, "points"> | undefined,
): WeaponDefinition {
  if (!roll) return w;
  const f = gearFigures([roll]);
  const shots = weaponMaxWholeShots(w.capacity, w.shotCost);
  return {
    ...w,
    damage: cents(w.damage * (1 + f.damage / 100)),
    ...(w.reloadMs
      ? { reloadMs: Math.round(w.reloadMs * (1 - f.reload / 100)) }
      : {}),
    // Whole shots, rounded up, so the stat is never worth nothing.
    capacity:
      w.capacity +
      (f.magazine
        ? w.shotCost * Math.ceil((shots * f.magazine) / 100 - 1e-9)
        : 0),
  };
}

/** Stored points, read back. Anything that is not a known stat with real points is dropped. */
export function readStatPoints(json: string): StatPoints {
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const points: StatPoints = {};
    for (const stat of Object.keys(ITEM_STATS) as ItemStat[]) {
      const value = raw[stat];
      if (typeof value === "number" && Number.isFinite(value) && value > 0)
        points[stat] = value;
    }
    return points;
  } catch {
    return {};
  }
}
export const isItemQuality = (value: string): value is ItemQuality =>
  (ITEM_QUALITIES as readonly string[]).includes(value);

const hash = (...parts: string[]) =>
  bytesToHex(sha256(utf8ToBytes(parts.join("\n"))));
/** One step of the private chain: the seed of this item, and the link for the next one. */
export const chainStep = (link: string, itemId: string, micros: bigint) => ({
  seed: hash("item-roll", link, itemId, micros.toString()),
  link: hash("item-roll-link", link, itemId, micros.toString()),
});
