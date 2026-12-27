/**
 * Effects of good items (wiki `Design/Features/Proposed/RPG Item Rolls and Uniques`). All numbers
 * are here; the rules are in `@sidereal/sim/item-effects`. Ordinary effects take a slot. Keepsake powers also spend a secondary stat line.
 */
import type { ItemQuality } from "./item-rolls";

/** Goes up with every change to how effects are drawn, so older items keep what they got. */
export const ITEM_EFFECT_REVISION = 1;

/** Slots by quality. An item below the level has none. */
export const EFFECT_SLOTS: Readonly<Partial<Record<ItemQuality, number>>> = {
  epic: 1,
  legendary: 2,
};
export const EFFECT_FIRST_LEVEL = 20;

/** Sets the target on fire. */
export const BURNING = {
  /** Chance for each second of hits, so that a fast gun is not better than a slow one. */
  chancePerSecond: 0.3,
  /** Share of the weapon's damage per second. */
  share: 0.1,
  stepMs: 1000,
  steps: 3,
  /** The most one fire takes, before armour. */
  maxDamage: 20,
  /** From the start of one fire to the next on the same target. */
  pauseMs: 9000,
} as const;
/** The target cannot aim or fire. Shorter-stun stats count. */
export const KNOCKOUT = {
  chancePerSecond: 0.08,
  stunMs: 1000,
  /** Nobody can be knocked out again before this, whoever hits them. */
  pauseMs: 12_000,
} as const;
/** A shield for the wearer when a hit leaves them below the share of their health. */
export const EMERGENCY_SHIELD = {
  below: 0.5,
  /** Before armour. */
  absorbs: 10,
  lastsMs: 5000,
  pauseMs: 60_000,
} as const;

/** PS-16 Scour. The large effect of a Unique: everybody around the target is stunned. */
export const GROUND_FAULT = {
  chancePerSecond: 0.2,
  radiusM: 3.5,
  stunMs: 1500,
  /** For the shooter. The pause of a knock-out holds for each body as well. */
  pauseMs: 20_000,
  /** How long the discharge is drawn. */
  showsMs: 700,
} as const;

const percent = (share: number) => Math.round(share * 100);
export const KEEPSAKE_EFFECTS = {
  "legend-house-edge": {
    label: "Loaded die",
    text: "Every sixth shot hits harder.",
    on: "unique",
  },
  "legend-little-argosy": {
    label: "Bow wave",
    text: "The first shot splits into a wide fan.",
    on: "unique",
  },
  "legend-keepers-lamp": {
    label: "Beacon",
    text: "The last shot reaches twice as far.",
    on: "unique",
  },
  "legend-double-feature": {
    label: "Second showing",
    text: "Every second shot fires a pair of crossing rays.",
    on: "unique",
  },
  "legend-cradle-song": {
    label: "Wind up",
    text: "Empty the magazine for a faster reload.",
    on: "unique",
  },
  "legend-whalefall": {
    label: "Reef",
    text: "The opening volley splits into a wall of five bolts.",
    on: "unique",
  },
  "legend-gold-seam": {
    label: "Mended seam",
    text: "The last round splits into a powerful pair.",
    on: "unique",
  },
  "legend-night-loom": {
    label: "Warp and weft",
    text: "Alternate between a straight beam and a narrow three-strand fan.",
    on: "unique",
  },
  "legend-spinnaker": {
    label: "Full sail",
    text: "The first shot of a full cell reaches further.",
    on: "unique",
  },
  "legend-the-narrows": {
    label: "Toll bridge",
    text: "Hold your aim steady between shots for a heavier hit.",
    on: "unique",
  },
  "legend-long-baseline": {
    label: "Parallax",
    text: "Swing your aim between sights for a pair of beams.",
    on: "unique",
  },
  "legend-borrowed-breath": {
    label: "Live coal",
    text: "A full magazine opens with a single concentrated slug.",
    on: "unique",
  },
  "legend-evensong": {
    label: "Chord",
    text: "The last shell fires a tight chord.",
    on: "unique",
  },
  "legend-slow-freight": {
    label: "Steam pressure",
    text: "The lower half of the belt fires faster.",
    on: "unique",
  },
  "legend-late-bloomer": {
    label: "Delayed bloom",
    text: "A slow fuse opens into a wider but lighter blast.",
    on: "unique",
  },
  "legend-folding-moon": {
    label: "Unfold",
    text: "Every third swing reaches further.",
    on: "unique",
  },
  "legend-pl4-breakwater": {
    label: "Breakwater",
    text: "Launch a single breaching charge with a short fuse.",
    on: "unique",
  },
} as const;
export const ITEM_EFFECTS = {
  ...KEEPSAKE_EFFECTS,
  burning: {
    label: "Burning",
    on: "weapon",
    text: `${percent(BURNING.chancePerSecond)}% chance each second of hits to set the target on fire for ${BURNING.steps} s, for ${percent(BURNING.share)}% of the weapon's damage`,
  },
  knockout: {
    label: "Knock-out",
    on: "weapon",
    text: `${percent(KNOCKOUT.chancePerSecond)}% chance each second of hits to stun the target for ${KNOCKOUT.stunMs / 1000} s`,
  },
  groundfault: {
    label: "Ground Fault",
    on: "unique",
    text: `${percent(GROUND_FAULT.chancePerSecond)}% chance each second of hits to stun everybody within ${GROUND_FAULT.radiusM} m of the target for ${GROUND_FAULT.stunMs / 1000} s, friends too. Once in ${GROUND_FAULT.pauseMs / 1000} s`,
  },
  shield: {
    label: "Emergency shield",
    on: "armour",
    text: `A hit that leaves you below ${percent(EMERGENCY_SHIELD.below)}% health raises a shield for ${EMERGENCY_SHIELD.absorbs} damage. Once a minute`,
  },
} as const satisfies Record<
  string,
  { label: string; on: "weapon" | "armour" | "unique"; text: string }
>;
export type ItemEffect = keyof typeof ITEM_EFFECTS;
/** The large effects, each on one Unique. The shared list never gives them. */
export type UniqueEffect = {
  [K in ItemEffect]: (typeof ITEM_EFFECTS)[K]["on"] extends "unique"
    ? K
    : never;
}[ItemEffect];
export const isItemEffect = (value: string): value is ItemEffect =>
  Object.hasOwn(ITEM_EFFECTS, value);
