import { MINING } from "@sidereal/content/asteroid-fields";
/**
 * Pure asteroid mining rules (#1180, #1045):
 * - Mining laser mounts derived from installed ship component catalog (`tool.kind === "mining"`).
 * - Deterministic chunk cutting times from catalog `rateKgPerS` and real item masses.
 * - Floating piece placement clear of rock radius for tractor, drone, or ship-contact pickup.
 * - Vein visual appearance mapping onto existing voxel asteroid mineral looks.
 * - Bounded scrap bills for wreck/scrap finds and non-unique rollable loot pools for loot crates.
 */
import type { FieldFindKind } from "@sidereal/content/asteroid-fields";
import {
  INVENTORY_DEFINITIONS,
  inventoryDefinition,
} from "@sidereal/content/inventory";
import type { ItemQuality } from "@sidereal/content/item-rolls";
import type { Bill } from "@sidereal/content/manufacturing";
import { rollModel } from "@sidereal/content/roll-models";
import { isLoot } from "@sidereal/content/station-shops";
import type { ShipPrefabDocumentV1 } from "@sidereal/content/ship-prefab";
import type { P2 } from "./eva";
import { prefabComponentDefinition } from "./prefab-deck-objects";
import {
  SALVAGE_LIMITS,
  createSeededPrng,
  type LootTableDocument,
} from "./salvage";
import { mountOrigin } from "./ship-defense";

export const MINING_LIMITS = {
  /** Units broken off into one floating collectable piece per laser cut cycle. */
  get chunkUnits() {
    return MINING.chunkUnits;
  },
  get minChunkSeconds() {
    return MINING.minChunkSeconds;
  },
  get maxChunkSeconds() {
    return MINING.maxChunkSeconds;
  },
  /** Direct contact pickup margin around a ship's hull bound (metres), no window needed. */
  piecePickupMarginM: 12,
  /** Fallback ship radius when hull bound is unavailable. */
  defaultShipRadiusM: 10,
  /** Floating ore chunk lifetime (30 minutes, matching scrap TTL). */
  pieceTtlMicros: 30n * 60n * 1_000_000n,
  /** Hold range grace while actively cutting (same 1.1x grace as salvage beams). */
  beamHoldMargin: 1.1,
  /** Range to reveal a rock's find site without destroying it first. */
  revealFindRangeM: 160,
  /** Maximum active beams processed in one world step. */
  maxBeamsPerStep: 32,
  /** Maximum contact pickups processed in one world step. */
  maxContactPickupsPerStep: 24,
  /** Cooldown & lifetime for throttled "Cargo full" ship notice. */
  cargoFullNoticeMicros: 4_000_000n,
} as const;

export type VeinAppearance =
  | "none"
  | "iron"
  | "copper"
  | "ice"
  | "crystal"
  | "titanium"
  | "silica"
  | "carbon";

export interface MiningLaserMount {
  readonly mountId: string;
  readonly at: P2;
  readonly rangeM: number;
  readonly rateKgPerS: number;
}

/** All mining laser mounts installed on a ship prefab, mirroring `salvageProjectors`. */
export const miningLasers = (doc: ShipPrefabDocumentV1): MiningLaserMount[] =>
  doc.mounts.flatMap(({ id, component, at }) => {
    const tool = prefabComponentDefinition(component)?.tool;
    return tool?.kind === "mining"
      ? [
          {
            mountId: id,
            at: mountOrigin(doc, { at } as Parameters<typeof mountOrigin>[1]),
            rangeM: tool.rangeM,
            rateKgPerS: Math.max(0.1, tool.rateKgPerS),
          },
        ]
      : [];
  });

/** Deterministic duration (microseconds) to cut one chunk with a mining laser. */
export function miningChunkDurationMicros(
  rateKgPerS: number,
  unitMassKg: number,
  chunkUnits: number = MINING_LIMITS.chunkUnits,
): bigint {
  const safeRate = Math.max(
    0.1,
    Number.isFinite(rateKgPerS) ? rateKgPerS : 0.4,
  );
  const safeMass = Math.max(
    0.2,
    Number.isFinite(unitMassKg) ? unitMassKg : 1.0,
  );
  const safeUnits = Math.max(1, Math.floor(chunkUnits));
  const rawSeconds = (safeUnits * safeMass) / (safeRate * MINING.rate);
  const seconds = Math.max(
    MINING_LIMITS.minChunkSeconds,
    Math.min(MINING_LIMITS.maxChunkSeconds, rawSeconds),
  );
  return BigInt(Math.round(seconds * 1_000_000));
}

/** Map an approved raw material ID to an existing voxel asteroid mineral seam look. */
export function veinAppearanceForMaterial(
  materialId: string | undefined,
): VeinAppearance {
  switch (materialId) {
    case "iron-ore":
      return "iron";
    case "titanium-ore":
      return "titanium";
    case "silica":
      return "silica";
    case "carbonaceous-rock":
      return "carbon";
    case "copper-ore":
      return "copper";
    case "water-ice":
      return "ice";
    case "phase-quartz":
      return "crystal";
    default:
      return "none";
  }
}

/** Position a newly cut floating piece cleanly outside the rock toward the mining ship. */
export function miningPiecePosition(
  rock: { x: number; y: number; radius: number },
  ship: { x: number; y: number },
  pieceIndex: number,
): { x: number; y: number } {
  const dx = ship.x - rock.x;
  const dy = ship.y - rock.y;
  const baseAngle =
    dx * dx + dy * dy > 1e-6 ? Math.atan2(dy, dx) : pieceIndex * 1.1;
  // Spread successive chunks gently along the facing arc so pieces stay distinct.
  const spread = ((pieceIndex % 5) - 2) * 0.22;
  const angle = baseAngle + spread;
  const dist = rock.radius + 5.5 + (pieceIndex % 3) * 1.4;
  return {
    x: rock.x + Math.cos(angle) * dist,
    y: rock.y + Math.sin(angle) * dist,
  };
}

const RARITY_MULTIPLIER: Record<ItemQuality, number> = {
  common: 1,
  uncommon: 1.5,
  rare: 2.2,
  epic: 3,
  legendary: 4,
};

/**
 * Deterministic bounded scrap bill for a field `wreck` or `scrap` find.
 * Uses only approved ship materials from `SHIP_MATERIAL_PRICE`, scaled by rarity and level,
 * so wrecks go through the existing scrap pipeline (`layScrap`) with nothing endless for free.
 */
export function fieldFindScrapBill(
  kind: Exclude<FieldFindKind, "loot-crate">,
  rarity: ItemQuality,
  level: number,
  seed: string,
  yields = { wreck: 4, scrap: 2, level: 0.025 },
): { bill: Bill; debris: string } {
  const rng = createSeededPrng(
    `field-scrap:${kind}:${rarity}:${level}:${seed}`,
  );
  const mult = RARITY_MULTIPLIER[rarity] ?? 1;
  const levelScale = 1 + Math.max(0, Math.min(60, level) - 1) * yields.level;
  const baseUnits =
    (kind === "wreck" ? yields.wreck : yields.scrap) * mult * levelScale;
  const bill: Bill = {
    "alloy-sheet": Math.max(1, Math.round(baseUnits * (0.7 + rng() * 0.5))),
    "metal-frame": Math.max(1, Math.round(baseUnits * (0.5 + rng() * 0.4))),
  };
  if (kind === "wreck") {
    bill["wire"] = Math.max(1, Math.round(baseUnits * (0.35 + rng() * 0.35)));
    if (rarity !== "common") {
      bill["pressure-seal"] = Math.max(
        1,
        Math.round(baseUnits * (0.25 + rng() * 0.25)),
      );
    }
    if (rarity === "epic" || rarity === "legendary") {
      bill["glass"] = Math.max(1, Math.round(baseUnits * (0.2 + rng() * 0.2)));
    }
  }
  const debrisKg = Math.max(4, Math.round(baseUnits * 2));
  const debris =
    kind === "wreck"
      ? `hull:${debrisKg},engine:${Math.max(2, Math.round(debrisKg * 0.4))},machine:${Math.max(2, Math.round(debrisKg * 0.3))}`
      : `hull:${debrisKg}`;
  return { bill, debris };
}

/**
 * Build a deterministic loot table for a field `loot-crate` find using ONLY existing
 * non-unique rollable items eligible at `level` that are for players (`isLoot`). Passed directly into `rollLootTable` + `createRoll`.
 */
export function fieldFindLootTable(
  level: number,
  rarity: ItemQuality,
  seed = "",
  only: (definitionId: string) => boolean = () => true,
  counts = { rare: 2, ordinary: 1 },
): LootTableDocument {
  const safeLevel = Math.max(1, Math.min(60, Math.floor(level) || 1));
  const eligible = INVENTORY_DEFINITIONS.filter((def) => {
    const model = rollModel(def.id);
    return (
      !!model && model.firstLevel <= safeLevel && isLoot(def.id) && only(def.id)
    );
  });
  let selected = eligible;
  if (eligible.length > SALVAGE_LIMITS.maxLootEntries) {
    // Deterministically sample 64 distinct eligible items inside SALVAGE_LIMITS.maxLootEntries.
    const rng = createSeededPrng(
      `field-loot-pool:${safeLevel}:${rarity}:${seed}`,
    );
    const pool = [...eligible];
    selected = [];
    while (selected.length < SALVAGE_LIMITS.maxLootEntries && pool.length) {
      const idx = Math.floor(rng() * pool.length);
      selected.push(pool.splice(idx, 1)[0]!);
    }
  }
  const rolls =
    rarity === "legendary" || rarity === "epic" || rarity === "rare"
      ? counts.rare
      : counts.ordinary;
  return {
    name: `field-loot-crate-l${safeLevel}-${rarity}`,
    rolls,
    emptyWeight: 0,
    entries: selected.map((def) => ({
      itemId: def.id,
      weight: 1,
      minQuantity: 1,
      maxQuantity: 1,
    })),
  };
}

/** Item level of the gear aboard a warship that a computer flies: that of the pilots it looks for. */
export const WARSHIP_LOOT_LEVEL = 5;
/** Its rounds, its scrap and its parts are the reward for every wreck. A gun or a piece of soldiers'
 * armour lies in so many of them, for the same pirates come back every day. */
export const WARSHIP_GEAR_SHARE = 0.15;
/** What such a ship may leave in its wreck beside that: never a Unique. */
export function warshipLootTable(
  seed: string,
  { level, share } = { level: WARSHIP_LOOT_LEVEL, share: WARSHIP_GEAR_SHARE },
): LootTableDocument {
  const table = fieldFindLootTable(
    level,
    "rare",
    seed,
    (id) =>
      /^wardrobe-(epic|legend)-/.test(id) ||
      !!inventoryDefinition(id).twoHanded,
  );
  return {
    ...table,
    name: "warship",
    rolls: 1,
    // Every entry weighs 1.
    emptyWeight: table.entries.length * (1 / share - 1),
  };
}
