/**
 * Every number of rolled items: the stat budget, what each quality adds, stat prices and limits,
 * quality odds, and which models are Uniques. The rules that read them are in
 * `@sidereal/sim/item-rolls`; only the server makes a roll. The model never decides quality or
 * stats (owner, 2026-12-23). Wiki: Design/Features/Proposed/RPG Item Rolls and Uniques.
 */
export const ITEM_ROLL_REVISION = 1;

export const ITEM_QUALITIES = [
  "common",
  "uncommon",
  "rare",
  "epic",
  "legendary",
] as const;
export type ItemQuality = (typeof ITEM_QUALITIES)[number];

/** Base points of an item = slot share × (`basePoints` + item level). */
export const ITEM_LEVELS = {
  max: 60,
  maxRequired: 50,
  basePoints: 50,
} as const;
/** Slots that are not here, such as the uniform and the visor, never roll. */
export const SLOT_SHARE: Readonly<Record<string, number>> = {
  hand: 1,
  chest: 1,
  legs: 0.8,
  helmet: 0.7,
  shoulders: 0.6,
  gloves: 0.5,
  boots: 0.5,
  back: 0.5,
  belt: 0.4,
};

/** Shares of the base points. A better quality has a stronger main stat and more lines beside it. */
export const QUALITY_BUDGET: Readonly<
  Record<ItemQuality, { main: number; lines: number; line: number }>
> = {
  common: { main: 0.5, lines: 1, line: 0.15 },
  uncommon: { main: 0.55, lines: 2, line: 0.15 },
  rare: { main: 0.6, lines: 3, line: 0.15 },
  epic: { main: 0.65, lines: 4, line: 0.15 },
  legendary: { main: 0.75, lines: 4, line: 0.18 },
};
/** What an item is worth beside a common one of the same model and level. */
export const QUALITY_PRICE: Readonly<Record<ItemQuality, number>> = {
  common: 1,
  uncommon: 1.5,
  rare: 3,
  epic: 6,
  legendary: 12,
};
/** One line may be this much larger or smaller than the next. The total is always spent. */
export const LINE_SPREAD = 0.25;

export const ITEM_STATS = {
  damage: { price: 4, limit: 20, unit: "%", label: "damage" },
  health: { price: 20, limit: 20, unit: "", label: "health" },
  armour: { price: 10, limit: 60, unit: "%", label: "armour" },
  reload: { price: 3, limit: 25, unit: "%", label: "faster reload" },
  magazine: { price: 3, limit: 25, unit: "%", label: "larger magazine" },
  recovery: { price: 2, limit: 50, unit: "%", label: "faster recovery" },
  medicine: { price: 2, limit: 50, unit: "%", label: "more from medkits" },
  stun: { price: 2, limit: 50, unit: "%", label: "shorter stuns" },
  blast: { price: 2, limit: 30, unit: "%", label: "less blast damage" },
} as const satisfies Record<
  string,
  { price: number; limit: number; unit: "" | "%"; label: string }
>;
export type ItemStat = keyof typeof ITEM_STATS;

/** A bigger magazine means whole shots, so a gun with fewer than this cannot roll it. */
export const MAGAZINE_MIN_SHOTS = 10;
/** The lowest item level of a weight class. */
export const WEIGHT_FIRST_LEVEL = {
  none: 1,
  light: 1,
  medium: 10,
  heavy: 20,
} as const;

/** Chances out of their own sum. */
export const QUALITY_ODDS = {
  found: { common: 600, uncommon: 260, rare: 110, epic: 27, legendary: 3 },
  crafted: { common: 55, uncommon: 30, rare: 12, epic: 3, legendary: 0 },
  /** A shop names the quality it sells, so these are never drawn. */
  shop: { common: 1, uncommon: 1, rare: 0, epic: 0, legendary: 0 },
  /** Armoury test copies, to try them all. */
  test: { common: 1, uncommon: 1, rare: 1, epic: 1, legendary: 1 },
} as const satisfies Record<string, Record<ItemQuality, number>>;
export type RollSource = keyof typeof QUALITY_ODDS;

/** The themed sets. The military, faction and work sets are ordinary models. */
const UNIQUE_SETS: Readonly<Record<string, ItemQuality>> = {
  kilnborn: "epic",
  understory: "epic",
  lamplighter: "epic",
  magpie: "epic",
  nightshift: "epic",
  honeywarden: "epic",
  firstlight: "epic",
  tidewall: "epic",
  bulkhead: "epic",
  longcomet: "epic",
  moonmoth: "legendary",
  orrery: "legendary",
  slipway: "legendary",
  calliope: "legendary",
  thunderhead: "legendary",
  anglermaw: "legendary",
};
/** The quality of a Unique, or undefined for a model that anyone can wear. The ids of Unique guns
 * start with `legend-` or, for the guns of a faction, `unique-`; what a faction wears starts with
 * `wardrobe-unique-`. All of them are epic. */
export function uniqueQuality(definitionId: string): ItemQuality | undefined {
  if (/^(legend|(wardrobe-)?unique)-/.test(definitionId)) return "epic";
  const set = /^wardrobe-(?:epic|legend)-([a-z0-9]+)-/.exec(definitionId)?.[1];
  return set && Object.hasOwn(UNIQUE_SETS, set) ? UNIQUE_SETS[set] : undefined;
}

/** The lowest quality that binds to whoever puts it on. */
const BINDS_FROM: ItemQuality = "rare";
/** When an item becomes one character's own for good. Undefined: it never does. */
export function bindRule(
  definitionId: string,
  quality?: ItemQuality,
): "equip" | "pickup" | undefined {
  if (uniqueQuality(definitionId)) return "pickup";
  return quality &&
    ITEM_QUALITIES.indexOf(quality) >= ITEM_QUALITIES.indexOf(BINDS_FROM)
    ? "equip"
    : undefined;
}

const MARKS: Readonly<Record<string, number>> = {
  common: 1,
  uncommon: 2,
  rare: 3,
  superior: 4,
};
/** The four shapes of a family are Mk 1 to Mk 4. The art names them after qualities, which an item
 * now has on its own. */
export const markName = (label: string) =>
  label.replace(
    / \((common|uncommon|rare|superior)\)$/,
    (_, shape: string) => ` Mk ${MARKS[shape]}`,
  );
