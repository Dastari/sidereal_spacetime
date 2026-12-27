/**
 * Pure rules of rolled items: what a model can roll, the roll itself, and what the points are worth.
 * The numbers are in `@sidereal/content/item-rolls`. Only the server rolls; the client uses the
 * same functions to show an item it already has.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { KEEPSAKE_EFFECTS } from "@sidereal/content/item-effects";
import { isDroneItemId } from "@sidereal/content/drone-rules";
import {
  ITEM_LEVELS,
  ITEM_QUALITIES,
  ITEM_STATS,
  LINE_SPREAD,
  QUALITY_BUDGET,
  type QualityWeights,
  SLOT_SHARE,
  uniqueQuality,
  type ItemQuality,
  type ItemStat,
  type RollSource,
} from "@sidereal/content/item-rolls";
import {
  rollModel,
  type RollModel,
  uniqueModel,
} from "@sidereal/content/roll-models";
import type { WeaponDefinition } from "@sidereal/content/weapons";
import { weaponMaxWholeShots } from "@sidereal/content/weapon-ammunition";
import { createSeededPrng } from "./salvage";

export { rollModel, type RollModel, uniqueModel };
export type StatPoints = Partial<Record<ItemStat, number>>;
/** What a roll adds to its model. */
export interface ItemRoll {
  readonly quality: ItemQuality;
  readonly itemLevel: number;
  readonly points: StatPoints;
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

export function rollQuality(unit: number, odds: QualityWeights): ItemQuality {
  let left = unit * ITEM_QUALITIES.reduce((sum, q) => sum + odds[q], 0);
  for (const q of ITEM_QUALITIES) if ((left -= odds[q]) < 0) return q;
  return "common";
}

const cents = (n: number) => Math.round(n * 100) / 100;
const basePoints = (m: RollModel, itemLevel: number) =>
  SLOT_SHARE[m.slot] * (ITEM_LEVELS.basePoints + itemLevel);
const mainPoints = (m: RollModel, itemLevel: number, quality: ItemQuality) =>
  cents(basePoints(m, itemLevel) * QUALITY_BUDGET[quality].main);
/** The whole roll of one item. The same seed always gives the same item. */
export function rollItem(
  seed: string,
  definitionId: string,
  level: number,
  source: RollSource,
  quality: ItemQuality | QualityWeights,
  ordered?: readonly ItemStat[],
): ItemRoll | undefined {
  if (isDroneItemId(definitionId)) {
    const next = createSeededPrng(seed);
    const q =
      typeof quality === "string" ? quality : rollQuality(next(), quality);
    const itemLevel = Math.min(
      ITEM_LEVELS.max,
      Math.max(1, Math.floor(level) || 1),
    );
    return { quality: q, itemLevel, points: {} };
  }
  const m = rollModel(definitionId);
  return m && drawItem(m, seed, level, source, quality, ordered);
}
/** A Unique has one design, so every copy has the same stats. Only the level of its source counts. */
export function uniqueItem(
  definitionId: string,
  level: number,
  source: RollSource,
): ItemRoll | undefined {
  const m = uniqueModel(definitionId);
  // Spend one secondary line on the power before distributing the remainder.
  // Existing grants keep their stored rolls.
  return (
    m &&
    drawItem(
      m,
      "unique:" + definitionId,
      level,
      source,
      uniqueQuality(definitionId)!,
      undefined,
      Object.hasOwn(KEEPSAKE_EFFECTS, definitionId) ? 1 : 0,
    )
  );
}
/** One copy with these values, also of a model that nobody has published yet. `ordered`: the stats its
 * maker wants, most wanted first. They change which lines it has, never how many or how much. */
export function drawItem(
  m: RollModel,
  seed: string,
  level: number,
  source: RollSource,
  quality: ItemQuality | QualityWeights,
  ordered?: readonly ItemStat[],
  spentLines = 0,
): ItemRoll {
  const next = createSeededPrng(seed),
    // Always consume the draw, including when the quality is pinned for replay.
    unit = next();
  const q = typeof quality === "string" ? quality : rollQuality(unit, quality),
    itemLevel = settledItemLevel(m, level, source),
    budget = QUALITY_BUDGET[q],
    lines = budget.lines - spentLines,
    base = basePoints(m, itemLevel);
  const pool = [...m.pool],
    picked: ItemStat[] = [];
  while (picked.length < lines && pool.length)
    picked.push(...pool.splice(Math.floor(next() * pool.length), 1));
  const wanted = ordered?.filter((s) => m.pool.includes(s)) ?? [];
  if (wanted.length >= picked.length)
    picked.splice(0, picked.length, ...wanted.slice(0, picked.length));
  const weights = picked.map(() => 1 + (next() * 2 - 1) * LINE_SPREAD),
    whole = weights.reduce((a, b) => a + b, 0),
    share = base * budget.line * lines;
  const points: StatPoints = { [m.main]: mainPoints(m, itemLevel, q) };
  picked.forEach((stat, i) => {
    points[stat] = cents((share * weights[i]) / whole);
  });
  return { quality: q, itemLevel, points };
}

/** What is certain before an item is made in this quality: its level and main stat, and how many more
 * stats it draws. A shop shows this. */
export function promisedRoll(
  definitionId: string,
  level: number,
  source: RollSource,
  quality: ItemQuality,
): (ItemRoll & { readonly more: number }) | undefined {
  if (isDroneItemId(definitionId)) {
    const itemLevel = Math.min(
      ITEM_LEVELS.max,
      Math.max(1, Math.floor(level) || 1),
    );
    return { quality, itemLevel, points: {}, more: 0 };
  }
  const m = rollModel(definitionId);
  if (!m) return;
  const itemLevel = settledItemLevel(m, level, source);
  return {
    quality,
    itemLevel,
    points: { [m.main]: mainPoints(m, itemLevel, quality) },
    more: Math.min(QUALITY_BUDGET[quality].lines, m.pool.length),
  };
}

/** How the points of a copy are shared out, and between what a line can come out. */
export function rollBudget(
  m: RollModel,
  level: number,
  quality: ItemQuality,
  source: RollSource = "found",
) {
  const itemLevel = settledItemLevel(m, level, source),
    base = basePoints(m, itemLevel),
    { lines, line } = QUALITY_BUDGET[quality],
    drawn = Math.min(lines, m.pool.length),
    whole = base * line * lines,
    // The largest line beside the smallest others, and the other way round.
    share = (mine: number, others: number) =>
      drawn ? (whole * mine) / (mine + (drawn - 1) * others) : 0,
    high = 1 + LINE_SPREAD,
    low = 1 - LINE_SPREAD;
  return {
    itemLevel,
    base: cents(base),
    main: mainPoints(m, itemLevel, quality),
    lines: drawn,
    linePoints: [cents(share(low, high)), cents(share(high, low))] as const,
    spent: cents(mainPoints(m, itemLevel, quality) + (drawn ? whole : 0)),
  };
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
