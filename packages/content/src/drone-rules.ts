import { tunedRow } from "./economy-factors";
/**
 * Unified utility drone tuning table for building, repairing, and scrap retrieval (#940, #986).
 *
 * Every number lives here so balance can be tuned in one place. Uses the existing `repair-drone`
 * item ("Hull repair drone", recipe in `REPAIR_RECIPES` / #1045) and the existing RPG item
 * qualities (`common` .. `legendary`) and item levels (`1..60`) from `item-rolls.ts` — no new
 * item names.
 *
 * A station berth lends four slow basic drones (`quality: "station"`) so no player is ever stuck
 * without a drone while docked.
 */
import { ITEM_LEVELS, ITEM_QUALITIES, type ItemQuality } from "./item-rolls";

export const DRONE_RULES_REVISION = 1;

/** Existing item definition ID for ship utility / repair / build / salvage drones. */
export const DRONE_ITEM_ID = "repair-drone" as const;

export const isDroneItemId = (definitionId: string): boolean =>
  definitionId === DRONE_ITEM_ID;

export type DroneQuality = "station" | ItemQuality;

export const DRONE_QUALITIES: readonly DroneQuality[] = [
  "station",
  ...ITEM_QUALITIES,
];

export const isDroneQuality = (value: string): value is DroneQuality =>
  (DRONE_QUALITIES as readonly string[]).includes(value);

export interface DroneIdentity {
  readonly quality: DroneQuality;
  readonly itemLevel: number;
}

export interface DroneBaseProfile {
  /** Items carried per trip at level 1. */
  readonly carryItems: number;
  /** Cruise flight speed in metres per second at level 1 (always below 12 m/s tractor beam). */
  readonly speedMs: number;
  /** On-site weld/install time per item in seconds at level 1. */
  readonly weldSecondsPerItem: number;
  /** Active work seconds per battery charge at level 1. */
  readonly workSeconds: number;
  /** Recharge seconds after a battery cycle. */
  readonly chargeSeconds: number;
}

export interface DroneSpec extends DroneIdentity {
  readonly carryItems: number;
  readonly speedMs: number;
  readonly weldSecondsPerItem: number;
  /** Loading / hover pickup overhead per trip in seconds. */
  readonly pickupSeconds: number;
  /** Hover gather time over a salvage pile in seconds. */
  readonly gatherSeconds: number;
  readonly workSeconds: number;
  readonly chargeSeconds: number;
}

/**
 * Base stats at level 1 for each quality.
 * Legendary at max level 60 reaches 11.4 m/s and 7 items/trip — fast for building, while still
 * slower than a ship tractor beam (12 m/s whole-pile pull) on space salvage.
 */
export const DRONE_BASE_PROFILES: Readonly<
  Record<DroneQuality, DroneBaseProfile>
> = {
  station: tunedRow(
    "drone-station",
    "Build drones",
    {
      carryItems: 1,
      speedMs: 4.0,
      weldSecondsPerItem: 2.0,
      workSeconds: 240,
      chargeSeconds: 90,
    },
    {
      weldSecondsPerItem: ["Station \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Station \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Station \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
  common: tunedRow(
    "drone-common",
    "Build drones",
    {
      carryItems: 1,
      speedMs: 4.5,
      weldSecondsPerItem: 1.8,
      workSeconds: 300,
      chargeSeconds: 80,
    },
    {
      weldSecondsPerItem: ["Common \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Common \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Common \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
  uncommon: tunedRow(
    "drone-uncommon",
    "Build drones",
    {
      carryItems: 2,
      speedMs: 5.5,
      weldSecondsPerItem: 1.5,
      workSeconds: 360,
      chargeSeconds: 70,
    },
    {
      weldSecondsPerItem: ["Uncommon \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Uncommon \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Uncommon \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
  rare: tunedRow(
    "drone-rare",
    "Build drones",
    {
      carryItems: 3,
      speedMs: 6.5,
      weldSecondsPerItem: 1.25,
      workSeconds: 420,
      chargeSeconds: 60,
    },
    {
      weldSecondsPerItem: ["Rare \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Rare \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Rare \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
  epic: tunedRow(
    "drone-epic",
    "Build drones",
    {
      carryItems: 4,
      speedMs: 8.0,
      weldSecondsPerItem: 1.0,
      workSeconds: 480,
      chargeSeconds: 50,
    },
    {
      weldSecondsPerItem: ["Epic \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Epic \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Epic \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
  legendary: tunedRow(
    "drone-legendary",
    "Build drones",
    {
      carryItems: 5,
      speedMs: 9.5,
      weldSecondsPerItem: 0.85,
      workSeconds: 540,
      chargeSeconds: 40,
    },
    {
      weldSecondsPerItem: ["Legendary \u00b7 Weld one item", "s", 0.1, 60, 2],
      workSeconds: ["Legendary \u00b7 Work per charge", "s", 10, 3600],
      chargeSeconds: ["Legendary \u00b7 Recharge", "s", 1, 600],
    },
    true,
  ),
};

/** Level scaling from itemLevel 1 to 60 (station basic lender drones do not scale). */
export const DRONE_LEVEL_SCALING = tunedRow(
  "drone-level",
  "Build drones",
  {
    /** Extra carry items gained every N levels above 1 (+1 at lv 26, +2 at lv 51). */
    carryStepLevels: 25,
    /** Speed gain across levels 1..60 (+20% at lv 60). */
    speedGainAtMax: 0.2,
    /** Weld-rate gain across levels 1..60 (+25% faster at lv 60). */
    weldGainAtMax: 0.25,
    /** Battery endurance gain across levels 1..60 (+25% longer at lv 60). */
    workGainAtMax: 0.25,
    /** Combined load/unload overhead for one build/repair trip in seconds. */
    pickupSeconds: 1.0,
    /** Hover time over a space salvage pile while loading, seconds. */
    gatherSeconds: 1.5,
  },
  {
    weldGainAtMax: ["Weld speed gain at max level", "share", 0, 1, 3],
    workGainAtMax: ["Endurance gain at max level", "share", 0, 1, 3],
    pickupSeconds: ["Loading and unloading", "s", 0.1, 30, 2],
    gatherSeconds: ["Collect salvage", "s", 0.1, 30, 2],
  },
  true,
);

/** Station dock lends four slow basic drones while docked so nobody is stuck without a drone. */
export const STATION_LENDER_DRONES = {
  quality: "station" as const,
  itemLevel: 1,
  count: 4,
} as const;

/** Default one-way haul distance (metres) when exact source/target positions are unavailable. */
export const DEFAULT_BUILD_HAUL_DISTANCE_M = 10;

/** Bulk kg per drone haul load when fabricating a ship part from raw ingots/resin. */
export const RAW_PART_BUNDLE_KG = 10;

/** Mass per assembly load (kg) when fitting a prefabricated ship part item (`part.<id>`). */
export const FINISHED_PART_LOAD_KG = 25;
export const FINISHED_PART_MIN_LOADS = 2;
export const FINISHED_PART_MAX_LOADS = 32;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Clamped whole item level for a drone (`1` for station basic, `1..60` for player drones). */
export function clampDroneLevel(
  quality: DroneQuality,
  itemLevel: number,
): number {
  if (quality === "station") return 1;
  return Math.max(1, Math.min(ITEM_LEVELS.max, Math.floor(itemLevel) || 1));
}

/** Resolves unified performance specs for one drone from its RPG quality and item level. */
export function droneSpecFor(quality: DroneQuality, itemLevel = 1): DroneSpec {
  const base = DRONE_BASE_PROFILES[quality];
  const level = clampDroneLevel(quality, itemLevel);
  if (quality === "station") {
    return {
      quality,
      itemLevel: 1,
      carryItems: base.carryItems,
      speedMs: base.speedMs,
      weldSecondsPerItem: base.weldSecondsPerItem,
      pickupSeconds: DRONE_LEVEL_SCALING.pickupSeconds,
      gatherSeconds: DRONE_LEVEL_SCALING.gatherSeconds,
      workSeconds: base.workSeconds,
      chargeSeconds: base.chargeSeconds,
    };
  }
  const frac = (level - 1) / (ITEM_LEVELS.max - 1);
  return {
    quality,
    itemLevel: level,
    carryItems:
      base.carryItems +
      Math.floor((level - 1) / DRONE_LEVEL_SCALING.carryStepLevels),
    speedMs: round2(
      base.speedMs * (1 + DRONE_LEVEL_SCALING.speedGainAtMax * frac),
    ),
    weldSecondsPerItem: round2(
      base.weldSecondsPerItem / (1 + DRONE_LEVEL_SCALING.weldGainAtMax * frac),
    ),
    pickupSeconds: DRONE_LEVEL_SCALING.pickupSeconds,
    gatherSeconds: DRONE_LEVEL_SCALING.gatherSeconds,
    workSeconds: Math.round(
      base.workSeconds * (1 + DRONE_LEVEL_SCALING.workGainAtMax * frac),
    ),
    chargeSeconds: base.chargeSeconds,
  };
}

/** Plain-words label for a drone quality/level in UI summaries. */
export function droneQualityLabel(
  quality: DroneQuality,
  itemLevel = 1,
): string {
  if (quality === "station") return "basic";
  const cap = quality[0]!.toUpperCase() + quality.slice(1);
  return `${cap} Lv ${clampDroneLevel(quality, itemLevel)}`;
}
