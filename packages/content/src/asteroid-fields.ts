import { tunedRow } from "./economy-factors";
import type { ItemQuality } from "./item-rolls";
import { isGoodOpen } from "./technology";

const RAW_MATERIALS = [
  "iron-ore",
  "nickel-ore",
  "copper-ore",
  "silica",
  "carbonaceous-rock",
  "water-ice",
  "phase-quartz",
  "titanium-ore",
  "uraninite",
  "raw-scrap",
] as const;
export type FieldRawMaterialId = (typeof RAW_MATERIALS)[number];
/** Approved raw materials from `manufacturing.ts` (owner-approved production chains, #1045). */
export const FIELD_RAW_MATERIALS: readonly FieldRawMaterialId[] =
  RAW_MATERIALS.filter(isGoodOpen);

export const FIELD_SHAPES = [
  "ellipsoid",
  "box",
  "polygon",
  "disc",
  "ellipse",
  "ring",
  "belt",
  "blob",
] as const;
export type AsteroidFieldShape = (typeof FIELD_SHAPES)[number];

export const PROCEDURAL_FIELD_SHAPES = [
  "disc",
  "ellipse",
  "ring",
  "belt",
  "blob",
] as const;
export type ProceduralFieldShape = (typeof PROCEDURAL_FIELD_SHAPES)[number];

export const FIELD_SIZE_DISTRIBUTIONS = [
  "uniform",
  "small-heavy",
  "large-heavy",
  "bell",
] as const;
export type FieldSizeDistribution = (typeof FIELD_SIZE_DISTRIBUTIONS)[number];

export const FIELD_FIND_KINDS = ["loot-crate", "wreck", "scrap"] as const;
export type FieldFindKind = (typeof FIELD_FIND_KINDS)[number];

export const FIELD_BRUSH_OPS = ["add", "erase", "density"] as const;
export type FieldBrushOp = (typeof FIELD_BRUSH_OPS)[number];

/** Default respawn time for emptied rocks: 3 days (259,200 s). */
export const DEFAULT_FIELD_RESPAWN_SECONDS = 3 * 86_400;

/** Painted brush stroke in local XY coordinates relative to the field origin. */
export interface FieldBrushStroke {
  x: number;
  y: number;
  /** Brush radius in metres. */
  radius: number;
  /** Stroke strength (0..1 for add/erase, 0.1..2 for density multiplier). */
  weight: number;
  op: FieldBrushOp;
}

export type FieldRockSizeBucket = "small" | "medium" | "large";

/** Base material units (kg) yielded per vein for each rock size bucket. */
export interface FieldSizeRichness {
  small: number;
  medium: number;
  large: number;
}

export interface FieldMaterialEntry {
  materialId: FieldRawMaterialId;
  /** Percent chance (0..100) that a rock spawns a vein of this material. */
  chancePct: number;
  richness: FieldSizeRichness;
}

export interface FieldFindEntry {
  kind: FieldFindKind;
  /** Percent chance (0..100) that a rock site spawns this find. */
  chancePct: number;
  rarity: ItemQuality;
  /** Optional item/wreck level band (1..20). */
  minLevel?: number;
  maxLevel?: number;
}

export interface FieldRockVein {
  readonly index: number;
  readonly materialId: FieldRawMaterialId;
  readonly totalUnits: number;
}

export interface FieldRockFind {
  readonly kind: FieldFindKind;
  readonly rarity: ItemQuality;
  readonly level: number;
}

export interface ProceduralFieldRock {
  readonly id: string;
  readonly fieldId: string;
  readonly cellX: number;
  readonly cellY: number;
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly radius: number;
  readonly seed: number;
  readonly sizeBucket: FieldRockSizeBucket;
  readonly veins: readonly FieldRockVein[];
  readonly find?: FieldRockFind;
}

export interface FieldStatsSummary {
  readonly estimatedRocks: number;
  readonly areaKm2: number;
  readonly expectedUnitsPerCycle: Readonly<Record<string, number>>;
  readonly expectedFindsPerCycle: Readonly<Record<FieldFindKind, number>>;
  readonly respawnSeconds: number;
}

const RAW_SET: ReadonlySet<string> = new Set(FIELD_RAW_MATERIALS);
const PROCEDURAL_SHAPE_SET: ReadonlySet<string> = new Set(
  PROCEDURAL_FIELD_SHAPES,
);

export const isFieldRawMaterial = (id: string): id is FieldRawMaterialId =>
  RAW_SET.has(id);

export const isProceduralFieldShape = (
  shape: string,
): shape is ProceduralFieldShape => PROCEDURAL_SHAPE_SET.has(shape);

/** True when a field generates rocks deterministically per cell with zero static DB rows. */
export function isProceduralField(field: {
  procedural?: boolean;
  shape: string;
  materials?: readonly unknown[];
  finds?: readonly unknown[];
}): boolean {
  return Boolean(
    field.procedural ||
    PROCEDURAL_SHAPE_SET.has(field.shape) ||
    (field.materials && field.materials.length > 0) ||
    (field.finds && field.finds.length > 0),
  );
}

export const MINING = tunedRow(
  "mining",
  "Mining",
  { chunkUnits: 5, minChunkSeconds: 1.5, maxChunkSeconds: 8, rate: 3.5 },
  {
    chunkUnits: ["Ore per cut", "kg", 1, 100],
    minChunkSeconds: ["Shortest cut", "s", 0.1, 60, 2],
    maxChunkSeconds: ["Longest cut", "s", 0.1, 600, 2],
    rate: ["Laser yield", "×", 0.1, 20, 2],
  },
  true,
);
export const FIELDS = tunedRow(
  "fields",
  "Asteroid fields",
  { respawn: 1, richness: 1, veins: 1, finds: 1 },
  {
    respawn: ["Time for rocks to return", "×", 0.01, 10, 3],
    richness: ["Ore per vein", "×", 0.01, 10, 3],
    veins: ["Vein chance", "×", 0, 10, 3],
    finds: ["Hidden find chance", "×", 0, 10, 3],
  },
);
export const SALVAGE = tunedRow(
  "finds",
  "Loot",
  {
    wreck: 4,
    scrap: 2,
    level: 0.025,
    rare: 2,
    ordinary: 1,
    gear: 0.15,
    heavy: 0.35,
    rounds: 1 / 3,
  },
  {
    wreck: ["Field wreck", "units", 1, 50],
    scrap: ["Loose scrap", "units", 1, 50],
    level: ["More scrap per level", "share", 0, 1, 4],
    rare: ["Rare crate", "rolls", 1, 16],
    ordinary: ["Ordinary crate", "rolls", 1, 16],
    gear: ["Warship gear chance", "share", 0.001, 1, 4],
    heavy: ["Heavy warship gear chance", "share", 0.001, 1, 4],
    rounds: ["Ammunition recovered", "share", 0, 1, 4],
  },
);
