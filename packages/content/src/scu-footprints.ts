/**
 * Modular SCU footprint & grid placement schema (issue #188).
 *
 * Pure, zero-dependency geometry and strict validation shared across `@sidereal/content`,
 * `@sidereal/sim`, `@sidereal/world` and `apps/dashboard`.
 *
 * Grid contract:
 * - Standard unit: 1 SCU = 1.0 m x 1.0 m (`scale: "1"`).
 * - Confirmed owner convention: ¼ SCU = 0.5 m x 0.5 m (`scale: "0.25"`, four per 1 m square).
 * - Plan frame: ship-local plan metres (+X fore, +Y port), matching `construction-grammar.ts`
 *   and `ship-prefab.ts`.
 * - Exact integer arithmetic: all placed occupied and clearance footprints project onto the
 *   canonical integer 0.5 m sub-cell lattice (`SCU_SUBCELLS_PER_METER = 2`), so mixed 1 SCU
 *   and 0.25 SCU masks intersect with zero floating-point drift.
 */
import type { FaceNormal, QuarterTurn } from "./construction-grammar";

/** Standard 1 SCU grid cell edge length in metres (1 SCU = 1 m x 1 m). */
export const SCU_CELL_M = 1 as const;
/** Confirmed ¼ SCU sub-grid cell edge length in metres (0.25 SCU = 0.5 m x 0.5 m, four per 1 m²). */
export const SCU_QUARTER_CELL_M = 0.5 as const;
/** Canonical integer sub-cells per metre (exact integer lattice for both 1 m and 0.5 m scales). */
export const SCU_SUBCELLS_PER_METER = 2 as const;

export const SCU_GRID_SCALES = ["1", "0.25"] as const;
export type ScuGridScale = (typeof SCU_GRID_SCALES)[number];

export const SCU_PLACEMENT_CATEGORIES = [
  "component",
  "door",
  "furniture",
  "cargo",
] as const;
export type ScuPlacementCategory = (typeof SCU_PLACEMENT_CATEGORIES)[number];

export const SCU_SNAP_MODES = [
  "full",
  "quarter",
  "edge",
  "center-full",
  "center-quarter",
] as const;
export type ScuSnapMode = (typeof SCU_SNAP_MODES)[number];

export const SCU_QUARTER_TURNS: readonly QuarterTurn[] = [0, 1, 2, 3];

export const SCU_FOOTPRINT_LIMITS = {
  maxCells: 64,
  maxClearanceCells: 64,
  maxSpanCells: 32,
  coordinate: 128,
  maxHeightM: 32,
  minElevationM: -16,
  maxElevationM: 32,
} as const;

export type ScuCell = readonly [number, number];
export type ScuRectM = readonly [number, number, number, number];
export type ScuEnvelopeM = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
];

/**
 * Authored or runtime modular SCU footprint mask in canonical plan coordinates
 * (`quarterTurns = 0`, facing `"fore"`, +X fore / +Y port).
 */
export interface ScuFootprintMask {
  readonly id?: string;
  readonly category: ScuPlacementCategory;
  readonly scale: ScuGridScale;
  /** Occupied integer grid cells `[cx, cy]` in local mask coordinates. */
  readonly cells: readonly ScuCell[];
  /**
   * Optional keep-clear / approach / operator cells in the same local grid coordinates.
   * May use coordinates outside `[0..w-1, 0..h-1]` (e.g. negative offsets in front of a door).
   */
  readonly clearanceCells?: readonly ScuCell[];
  /** Optional default snap policy for placement and dashboard ghosting. */
  readonly snap?: ScuSnapMode;
  /** Optional allowed quarter turns (defaults to all four `[0, 1, 2, 3]`). */
  readonly allowedRotations?: readonly QuarterTurn[];
  /** Optional vertical height envelope in metres (metadata only; never overrides actuators). */
  readonly heightM?: number;
  /** Optional elevation above deck floor in metres (default 0). */
  readonly elevationM?: number;
  /** Optional preserved 3D envelope `[min, max]` in metres from a component definition. */
  readonly envelopeM?: ScuEnvelopeM;
}

/** Normalized canonical footprint with derived bounds, SCU area and connectivity. */
export interface NormalizedScuFootprint {
  readonly mask: ScuFootprintMask;
  /** Shift applied to original cells so occupied min corner sits at `[0, 0]`. */
  readonly offsetCells: readonly [number, number];
  /** Occupied bounding extent in mask cells `[widthCells, heightCells]`. */
  readonly boundsCells: readonly [number, number];
  /** Occupied bounding extent in metres `[widthM, heightM]`. */
  readonly boundsM: readonly [number, number];
  /** Area of occupied cells in SCU (`1` per 1 m cell, `0.25` per 0.5 m cell). */
  readonly occupiedScu: number;
  /** Area of clearance cells in SCU. */
  readonly clearanceScu: number;
  /** True when occupied cells form a single 4-connected component. */
  readonly connected: boolean;
}

/** World/plan-projected modular footprint at a specific origin and quarter-turn rotation. */
export interface PlacedScuFootprint {
  readonly mask: ScuFootprintMask;
  readonly quarterTurns: QuarterTurn;
  /** Min corner of occupied bounding box in plan metres `[x, y]`. */
  readonly originM: readonly [number, number];
  /** Center of occupied bounding box in plan metres `[x, y]`. */
  readonly centerM: readonly [number, number];
  /** Occupied bounding box `[x0, y0, x1, y1]` in plan metres. */
  readonly aabbM: ScuRectM;
  /** Bounding box covering both occupied and clearance cells `[x0, y0, x1, y1]` in plan metres. */
  readonly totalAabbM: ScuRectM;
  /** Mask cell edge length in metres (`1` or `0.5`). */
  readonly cellStepM: number;
  /** Occupied area in SCU. */
  readonly occupiedScu: number;
  /** Clearance area in SCU. */
  readonly clearanceScu: number;
  /** Exact occupied integer coordinates on the canonical 0.5 m sub-cell lattice. */
  readonly occupiedSubCells: readonly ScuCell[];
  /** Exact clearance integer coordinates on the canonical 0.5 m sub-cell lattice. */
  readonly clearanceSubCells: readonly ScuCell[];
  /** Minimal merged axis-aligned rectangles covering the exact occupied mask (metres). */
  readonly occupiedRectsM: readonly ScuRectM[];
  /** Minimal merged axis-aligned rectangles covering the exact clearance mask (metres). */
  readonly clearanceRectsM: readonly ScuRectM[];
}

export interface ScuOverlapReport {
  readonly occupiedOverlap: boolean;
  readonly clearanceConflict: boolean;
  readonly collides: boolean;
  readonly overlappingSubCells: readonly ScuCell[];
  readonly clearanceConflictSubCells: readonly ScuCell[];
}

const MASK_ID_RE = /^[a-z0-9][a-z0-9._:/-]{0,95}$/i;

const FACE_TO_QT: Record<FaceNormal, QuarterTurn> = {
  fore: 0,
  port: 1,
  aft: 2,
  starboard: 3,
};

const QT_TO_FACE: Record<QuarterTurn, FaceNormal> = {
  0: "fore",
  1: "port",
  2: "aft",
  3: "starboard",
};

function fail(path: string, why: string): never {
  throw Error(`Invalid SCU footprint (${path}): ${why}`);
}

function cellKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

function sortCells(cells: readonly ScuCell[]): [number, number][] {
  return cells
    .map(([x, y]): [number, number] => [x + 0, y + 0])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

export function scuCellEdgeM(scale: ScuGridScale): number {
  return scale === "1" ? SCU_CELL_M : SCU_QUARTER_CELL_M;
}

export function scuCellArea(scale: ScuGridScale): number {
  return scale === "1" ? 1 : 0.25;
}

export function scuSubCellSpan(scale: ScuGridScale): 1 | 2 {
  return scale === "1" ? SCU_SUBCELLS_PER_METER : 1;
}

export function quarterTurnsFromFaceNormal(normal: FaceNormal): QuarterTurn {
  return FACE_TO_QT[normal];
}

export function faceNormalFromQuarterTurns(qt: QuarterTurn): FaceNormal {
  return QT_TO_FACE[qt];
}

export function yawRadFromQuarterTurns(qt: QuarterTurn): number {
  return (qt * Math.PI) / 2;
}

/**
 * Convert a yaw angle in radians to the nearest exact quarter turn when within `toleranceRad`,
 * or `null` when non-orthogonal.
 */
export function quarterTurnsFromYawRad(
  yawRad: number,
  toleranceRad = 1e-4,
): QuarterTurn | null {
  if (!Number.isFinite(yawRad)) return null;
  const turns = yawRad / (Math.PI / 2);
  const nearest = Math.round(turns);
  if (Math.abs(turns - nearest) * (Math.PI / 2) > toleranceRad) return null;
  return (((nearest % 4) + 4) % 4) as QuarterTurn;
}

/**
 * Strictly validate and reconcile `yawRad` and `quarterTurns` for an SCU footprint.
 * Rejects off-axis yaw and any mismatch between `yawRad` and `quarterTurns`.
 */
export function resolveScuQuarterTurns(options: {
  readonly yawRad?: number;
  readonly quarterTurns?: number;
  readonly toleranceRad?: number;
}):
  | {
      readonly ok: true;
      readonly quarterTurns: QuarterTurn;
      readonly yawRad: number;
    }
  | { readonly ok: false; readonly reason: string } {
  const { yawRad, quarterTurns, toleranceRad = 1e-4 } = options;
  if (
    quarterTurns !== undefined &&
    quarterTurns !== 0 &&
    quarterTurns !== 1 &&
    quarterTurns !== 2 &&
    quarterTurns !== 3
  ) {
    return {
      ok: false,
      reason: `Rotation must be an integer quarter turn 0..3 (got ${String(quarterTurns)})`,
    };
  }
  if (yawRad !== undefined) {
    const yawQt = quarterTurnsFromYawRad(yawRad, toleranceRad);
    if (yawQt === null) {
      return {
        ok: false,
        reason: `Off-axis yaw (${yawRad} rad) is not allowed for SCU footprints; yaw must align to a 90° quarter turn`,
      };
    }
    if (quarterTurns !== undefined && quarterTurns !== yawQt) {
      return {
        ok: false,
        reason: `Inconsistent rotation: quarterTurns (${quarterTurns}) does not match yaw (${yawQt})`,
      };
    }
    return {
      ok: true,
      quarterTurns: yawQt,
      yawRad: yawRadFromQuarterTurns(yawQt),
    };
  }
  const qt = (quarterTurns ?? 0) as QuarterTurn;
  return {
    ok: true,
    quarterTurns: qt,
    yawRad: yawRadFromQuarterTurns(qt),
  };
}

/** Check whether two SCU footprint masks have identical canonical category, scale, occupied and clearance cells. */
export function scuFootprintMasksEqual(
  a: ScuFootprintMask,
  b: ScuFootprintMask,
): boolean {
  const na = readScuFootprintMask(a);
  const nb = readScuFootprintMask(b);
  if (na.category !== nb.category || na.scale !== nb.scale) return false;
  if (na.cells.length !== nb.cells.length) return false;
  for (let i = 0; i < na.cells.length; i++) {
    if (
      na.cells[i][0] !== nb.cells[i][0] ||
      na.cells[i][1] !== nb.cells[i][1]
    ) {
      return false;
    }
  }
  const ca = na.clearanceCells ?? [];
  const cb = nb.clearanceCells ?? [];
  if (ca.length !== cb.length) return false;
  for (let i = 0; i < ca.length; i++) {
    if (ca[i][0] !== cb[i][0] || ca[i][1] !== cb[i][1]) return false;
  }
  return true;
}

/** Convert a placed mask min-corner origin `[x0, y0]` to the occupied bounding-box centre `[cx, cy]`. */
export function scuCenterFromOrigin(
  originM: readonly [number, number],
  mask: ScuFootprintMask,
  quarterTurns: QuarterTurn = 0,
): [number, number] {
  const rotated = rotateScuFootprint(mask, quarterTurns);
  const norm = normalizeScuFootprintMask(rotated);
  return [
    originM[0] + norm.boundsM[0] / 2 + 0,
    originM[1] + norm.boundsM[1] / 2 + 0,
  ];
}

/** Convert a centre-based plan position `[cx, cy]` to the mask min-corner origin `[x0, y0]`. */
export function scuOriginFromCenter(
  centerM: readonly [number, number],
  mask: ScuFootprintMask,
  quarterTurns: QuarterTurn = 0,
): [number, number] {
  const rotated = rotateScuFootprint(mask, quarterTurns);
  const norm = normalizeScuFootprintMask(rotated);
  return [
    centerM[0] - norm.boundsM[0] / 2 + 0,
    centerM[1] - norm.boundsM[1] / 2 + 0,
  ];
}

/**
 * Project a modular SCU footprint mask from an explicit bounding-box centre `[cx, cy]`
 * (for centre-based renderers and fixture placement groups). Throws if the resulting
 * min corner does not land on the exact 0.5 m sub-cell lattice.
 */
export function placeScuFootprintFromCenter(
  mask: ScuFootprintMask,
  centerM: readonly [number, number],
  quarterTurns: QuarterTurn = 0,
): PlacedScuFootprint {
  const originM = scuOriginFromCenter(centerM, mask, quarterTurns);
  return placeScuFootprint(mask, originM, quarterTurns);
}

export interface ScuCenterFixturePart {
  readonly centerM: readonly [number, number];
  readonly footprintM: readonly [number, number];
  readonly rectM: ScuRectM;
  /** Axis-aligned plan yaw (0 rad) because `footprintM` is already in rotated plan axes. */
  readonly yaw: 0;
  readonly quarterTurns: QuarterTurn;
}

/**
 * Decompose a placed SCU footprint into compatible centre-based rectangular parts
 * (`{ centerM, footprintM, rectM, yaw: 0 }`) so centre-based renderers, physics colliders,
 * and atomic fixture placement groups never confuse mask min-corner origin with item centre.
 */
export function decomposeScuFootprintToCenterFixtures(
  placed: PlacedScuFootprint,
  options: { readonly mode?: "rects" | "cells" } = {},
): ScuCenterFixturePart[] {
  const mode = options.mode ?? "rects";
  const rects: readonly ScuRectM[] =
    mode === "cells"
      ? placed.mask.cells.map(([cx, cy]): ScuRectM => {
          const step = placed.cellStepM;
          const x0 = placed.originM[0] + cx * step + 0;
          const y0 = placed.originM[1] + cy * step + 0;
          return [x0, y0, x0 + step + 0, y0 + step + 0];
        })
      : placed.occupiedRectsM;
  return rects.map((rectM) => ({
    centerM: [(rectM[0] + rectM[2]) / 2 + 0, (rectM[1] + rectM[3]) / 2 + 0],
    footprintM: [rectM[2] - rectM[0] + 0, rectM[3] - rectM[1] + 0],
    rectM,
    yaw: 0,
    quarterTurns: placed.quarterTurns,
  }));
}

export function defaultScuSnapMode(
  mask: Pick<ScuFootprintMask, "category" | "scale" | "snap">,
): ScuSnapMode {
  if (mask.snap) return mask.snap;
  if (mask.category === "door") return "edge";
  return mask.scale === "0.25" ? "quarter" : "full";
}

export function scuSnapStepM(scale: ScuGridScale, snap: ScuSnapMode): number {
  if (snap === "quarter" || snap === "center-quarter") {
    return SCU_QUARTER_CELL_M;
  }
  if (snap === "edge") {
    return scale === "0.25" ? SCU_QUARTER_CELL_M : SCU_CELL_M;
  }
  return SCU_CELL_M;
}

/** Snap a single coordinate onto an exact SCU step (`1` or `0.5` m) with zero `-0`. */
export function snapCoordinateToScu(value: number, stepM: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(stepM) || stepM <= 0) {
    throw Error("SCU snap requires finite coordinates and positive step");
  }
  const scaled = Math.round(value / stepM);
  return scaled * stepM + 0;
}

/** Snap a plan-space point onto the 1 SCU (1.0 m) or ¼ SCU (0.5 m) grid. */
export function snapPointToScuGrid(
  pointM: readonly [number, number],
  scale: ScuGridScale = "1",
  mode?: "full" | "quarter",
): [number, number] {
  const stepM =
    mode === "quarter"
      ? SCU_QUARTER_CELL_M
      : mode === "full"
        ? SCU_CELL_M
        : scuCellEdgeM(scale);
  return [
    snapCoordinateToScu(pointM[0], stepM),
    snapCoordinateToScu(pointM[1], stepM),
  ];
}

/** Check whether a plan-space origin lies exactly on the required SCU snap lattice. */
export function isOriginOnScuGrid(
  originM: readonly [number, number],
  scale: ScuGridScale,
  snap?: ScuSnapMode,
): boolean {
  const [x, y] = originM;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    Math.abs(x) > SCU_FOOTPRINT_LIMITS.coordinate ||
    Math.abs(y) > SCU_FOOTPRINT_LIMITS.coordinate
  ) {
    return false;
  }
  const effectiveSnap: ScuSnapMode =
    snap ?? (scale === "0.25" ? "quarter" : "full");
  const stepM = scuSnapStepM(scale, effectiveSnap);
  const mult = Math.round(1 / stepM);
  return Number.isInteger(x * mult) && Number.isInteger(y * mult);
}

/**
 * Strictly parse and validate an untrusted SCU footprint mask (rejects unknown / auto-decor
 * keys, empty masks, duplicate cells, non-integer coordinates, occupied/clearance collisions,
 * and out-of-budget dimensions). Returns the canonical normalized mask.
 */
export function readScuFootprintMask(
  value: unknown,
  path = "scuFootprint",
): ScuFootprintMask {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(path, "expected an object");
  }
  const o = value as Record<string, unknown>;
  const required = ["category", "scale", "cells"];
  const optional = [
    "id",
    "clearanceCells",
    "snap",
    "allowedRotations",
    "heightM",
    "elevationM",
    "envelopeM",
  ];
  for (const key of Object.keys(o)) {
    if (!required.includes(key) && !optional.includes(key)) {
      fail(path, `unknown field ${key}`);
    }
  }
  for (const key of required) {
    if (!(key in o)) fail(path, `missing field ${key}`);
  }

  let id: string | undefined;
  if (o.id !== undefined) {
    if (typeof o.id !== "string" || !MASK_ID_RE.test(o.id)) {
      fail(`${path}.id`, "invalid footprint id");
    }
    id = o.id;
  }

  if (
    typeof o.category !== "string" ||
    !(SCU_PLACEMENT_CATEGORIES as readonly string[]).includes(o.category)
  ) {
    fail(
      `${path}.category`,
      `expected one of ${SCU_PLACEMENT_CATEGORIES.join(", ")}`,
    );
  }
  const category = o.category as ScuPlacementCategory;

  if (
    typeof o.scale !== "string" ||
    !(SCU_GRID_SCALES as readonly string[]).includes(o.scale)
  ) {
    fail(`${path}.scale`, `expected one of ${SCU_GRID_SCALES.join(", ")}`);
  }
  const scale = o.scale as ScuGridScale;

  if (
    !Array.isArray(o.cells) ||
    o.cells.length === 0 ||
    o.cells.length > SCU_FOOTPRINT_LIMITS.maxCells
  ) {
    fail(
      `${path}.cells`,
      `expected 1..${SCU_FOOTPRINT_LIMITS.maxCells} occupied cells`,
    );
  }

  const readCell = (raw: unknown, cPath: string): [number, number] => {
    if (!Array.isArray(raw) || raw.length !== 2) {
      fail(cPath, "expected [cx, cy] integer pair");
    }
    const [cx, cy] = raw;
    if (
      typeof cx !== "number" ||
      !Number.isInteger(cx) ||
      Math.abs(cx) > SCU_FOOTPRINT_LIMITS.coordinate ||
      typeof cy !== "number" ||
      !Number.isInteger(cy) ||
      Math.abs(cy) > SCU_FOOTPRINT_LIMITS.coordinate
    ) {
      fail(
        cPath,
        `expected integer coordinates in [${-SCU_FOOTPRINT_LIMITS.coordinate}, ${SCU_FOOTPRINT_LIMITS.coordinate}]`,
      );
    }
    return [cx + 0, cy + 0];
  };

  const occupiedSeen = new Set<string>();
  const rawCells: [number, number][] = [];
  for (let i = 0; i < o.cells.length; i++) {
    const cell = readCell(o.cells[i], `${path}.cells[${i}]`);
    const k = cellKey(cell[0], cell[1]);
    if (occupiedSeen.has(k)) {
      fail(
        `${path}.cells[${i}]`,
        `duplicate occupied cell [${cell[0]}, ${cell[1]}]`,
      );
    }
    occupiedSeen.add(k);
    rawCells.push(cell);
  }

  const minX = Math.min(...rawCells.map((c) => c[0]));
  const maxX = Math.max(...rawCells.map((c) => c[0]));
  const minY = Math.min(...rawCells.map((c) => c[1]));
  const maxY = Math.max(...rawCells.map((c) => c[1]));
  const spanX = maxX - minX + 1;
  const spanY = maxY - minY + 1;
  if (
    spanX > SCU_FOOTPRINT_LIMITS.maxSpanCells ||
    spanY > SCU_FOOTPRINT_LIMITS.maxSpanCells
  ) {
    fail(
      `${path}.cells`,
      `footprint span ${spanX}x${spanY} exceeds limit ${SCU_FOOTPRINT_LIMITS.maxSpanCells}`,
    );
  }

  let clearanceCells: [number, number][] | undefined;
  if (o.clearanceCells !== undefined) {
    if (
      !Array.isArray(o.clearanceCells) ||
      o.clearanceCells.length > SCU_FOOTPRINT_LIMITS.maxClearanceCells
    ) {
      fail(
        `${path}.clearanceCells`,
        `expected array of at most ${SCU_FOOTPRINT_LIMITS.maxClearanceCells} clearance cells`,
      );
    }
    const clearanceSeen = new Set<string>();
    const rawClearance: [number, number][] = [];
    for (let i = 0; i < o.clearanceCells.length; i++) {
      const cell = readCell(
        o.clearanceCells[i],
        `${path}.clearanceCells[${i}]`,
      );
      const k = cellKey(cell[0], cell[1]);
      if (occupiedSeen.has(k)) {
        fail(
          `${path}.clearanceCells[${i}]`,
          `clearance cell [${cell[0]}, ${cell[1]}] overlaps occupied cell`,
        );
      }
      if (clearanceSeen.has(k)) {
        fail(
          `${path}.clearanceCells[${i}]`,
          `duplicate clearance cell [${cell[0]}, ${cell[1]}]`,
        );
      }
      clearanceSeen.add(k);
      rawClearance.push([cell[0] - minX, cell[1] - minY]);
    }
    if (rawClearance.length > 0) {
      clearanceCells = sortCells(rawClearance);
    }
  }

  let snap: ScuSnapMode | undefined;
  if (o.snap !== undefined) {
    if (
      typeof o.snap !== "string" ||
      !(SCU_SNAP_MODES as readonly string[]).includes(o.snap)
    ) {
      fail(`${path}.snap`, `expected one of ${SCU_SNAP_MODES.join(", ")}`);
    }
    snap = o.snap as ScuSnapMode;
  }

  let allowedRotations: QuarterTurn[] | undefined;
  if (o.allowedRotations !== undefined) {
    if (!Array.isArray(o.allowedRotations) || o.allowedRotations.length === 0) {
      fail(
        `${path}.allowedRotations`,
        "expected non-empty array of quarter turns",
      );
    }
    const rotSet = new Set<QuarterTurn>();
    for (let i = 0; i < o.allowedRotations.length; i++) {
      const r = o.allowedRotations[i];
      if (r !== 0 && r !== 1 && r !== 2 && r !== 3) {
        fail(
          `${path}.allowedRotations[${i}]`,
          "expected quarter turn 0, 1, 2 or 3",
        );
      }
      if (rotSet.has(r)) {
        fail(`${path}.allowedRotations[${i}]`, `duplicate quarter turn ${r}`);
      }
      rotSet.add(r);
    }
    allowedRotations = [...rotSet].sort((a, b) => a - b);
  }

  let heightM: number | undefined;
  if (o.heightM !== undefined) {
    if (
      typeof o.heightM !== "number" ||
      !Number.isFinite(o.heightM) ||
      o.heightM <= 0 ||
      o.heightM > SCU_FOOTPRINT_LIMITS.maxHeightM
    ) {
      fail(
        `${path}.heightM`,
        `expected finite height in (0, ${SCU_FOOTPRINT_LIMITS.maxHeightM}]`,
      );
    }
    heightM = Math.round(o.heightM * 1e6) / 1e6 + 0;
  }

  let elevationM: number | undefined;
  if (o.elevationM !== undefined) {
    if (
      typeof o.elevationM !== "number" ||
      !Number.isFinite(o.elevationM) ||
      o.elevationM < SCU_FOOTPRINT_LIMITS.minElevationM ||
      o.elevationM > SCU_FOOTPRINT_LIMITS.maxElevationM
    ) {
      fail(
        `${path}.elevationM`,
        `expected finite elevation in [${SCU_FOOTPRINT_LIMITS.minElevationM}, ${SCU_FOOTPRINT_LIMITS.maxElevationM}]`,
      );
    }
    elevationM = Math.round(o.elevationM * 1e6) / 1e6 + 0;
  }

  let envelopeM: ScuEnvelopeM | undefined;
  if (o.envelopeM !== undefined) {
    if (!Array.isArray(o.envelopeM) || o.envelopeM.length !== 2) {
      fail(
        `${path}.envelopeM`,
        "expected [[minX, minY, minZ], [maxX, maxY, maxZ]]",
      );
    }
    const [lo, hi] = o.envelopeM;
    const isVec3 = (v: unknown): v is [number, number, number] =>
      Array.isArray(v) &&
      v.length === 3 &&
      v.every((n) => typeof n === "number" && Number.isFinite(n));
    if (!isVec3(lo) || !isVec3(hi) || lo.some((v, idx) => v >= hi[idx])) {
      fail(`${path}.envelopeM`, "expected valid min < max 3D envelope");
    }
    envelopeM = [
      [lo[0] + 0, lo[1] + 0, lo[2] + 0],
      [hi[0] + 0, hi[1] + 0, hi[2] + 0],
    ];
  }

  const shiftedCells = sortCells(
    rawCells.map(([cx, cy]) => [cx - minX, cy - minY] as const),
  );

  return {
    ...(id !== undefined ? { id } : {}),
    category,
    scale,
    cells: shiftedCells,
    ...(clearanceCells ? { clearanceCells } : {}),
    ...(snap !== undefined ? { snap } : {}),
    ...(allowedRotations ? { allowedRotations } : {}),
    ...(heightM !== undefined ? { heightM } : {}),
    ...(elevationM !== undefined ? { elevationM } : {}),
    ...(envelopeM ? { envelopeM } : {}),
  };
}

/** Normalize a mask and compute its bounds, SCU area and 4-connectivity. */
export function normalizeScuFootprintMask(
  mask: ScuFootprintMask,
): NormalizedScuFootprint {
  const rawMinX = Math.min(...mask.cells.map((c) => c[0]));
  const rawMinY = Math.min(...mask.cells.map((c) => c[1]));
  const canonical = readScuFootprintMask(mask);
  const maxX = Math.max(...canonical.cells.map((c) => c[0]));
  const maxY = Math.max(...canonical.cells.map((c) => c[1]));
  const wCells = maxX + 1;
  const hCells = maxY + 1;
  const edge = scuCellEdgeM(canonical.scale);
  const area = scuCellArea(canonical.scale);

  // 4-connected BFS check
  const set = new Set(canonical.cells.map(([x, y]) => cellKey(x, y)));
  const visited = new Set<string>();
  const queue: ScuCell[] = [canonical.cells[0]];
  visited.add(cellKey(canonical.cells[0][0], canonical.cells[0][1]));
  while (queue.length > 0) {
    const [cx, cy] = queue.shift()!;
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const k = cellKey(cx + dx, cy + dy);
      if (set.has(k) && !visited.has(k)) {
        visited.add(k);
        queue.push([cx + dx, cy + dy]);
      }
    }
  }

  return {
    mask: canonical,
    offsetCells: [rawMinX + 0, rawMinY + 0],
    boundsCells: [wCells, hCells],
    boundsM: [wCells * edge + 0, hCells * edge + 0],
    occupiedScu: canonical.cells.length * area,
    clearanceScu: (canonical.clearanceCells?.length ?? 0) * area,
    connected: visited.size === canonical.cells.length,
  };
}

export function isRotationAllowed(
  mask: Pick<ScuFootprintMask, "allowedRotations">,
  quarterTurns: QuarterTurn,
): boolean {
  if (!mask.allowedRotations) return true;
  return mask.allowedRotations.includes(quarterTurns);
}

/**
 * Deterministically rotate an SCU footprint counter-clockwise by `quarterTurns * 90°`.
 * The rotated occupied cells always remain normalized to min corner `[0, 0]`, while
 * clearance cells transform with the exact same rigid transform so relative approach
 * offsets are preserved under all four orientations.
 */
export function rotateScuFootprint(
  mask: ScuFootprintMask,
  quarterTurns: QuarterTurn,
): ScuFootprintMask {
  const norm = normalizeScuFootprintMask(mask);
  const qt = (((quarterTurns % 4) + 4) % 4) as QuarterTurn;
  if (qt === 0) return norm.mask;
  const [w, h] = norm.boundsCells;
  const transform = ([x, y]: ScuCell): [number, number] => {
    if (qt === 1) return [h - 1 - y, x];
    if (qt === 2) return [w - 1 - x, h - 1 - y];
    return [y, w - 1 - x];
  };
  return {
    ...norm.mask,
    cells: sortCells(norm.mask.cells.map(transform)),
    ...(norm.mask.clearanceCells
      ? {
          clearanceCells: sortCells(norm.mask.clearanceCells.map(transform)),
        }
      : {}),
  };
}

/**
 * Snap a cursor position (plan metres) to the canonical min-corner origin of a rotated
 * SCU footprint according to its snap mode.
 */
export function snapScuPlacementOrigin(
  cursorM: readonly [number, number],
  mask: ScuFootprintMask,
  quarterTurns: QuarterTurn = 0,
  mode?: ScuSnapMode,
): [number, number] {
  const rotated = rotateScuFootprint(mask, quarterTurns);
  const norm = normalizeScuFootprintMask(rotated);
  const effectiveMode = mode ?? defaultScuSnapMode(rotated);
  const stepM = scuSnapStepM(rotated.scale, effectiveMode);
  if (effectiveMode === "center-full" || effectiveMode === "center-quarter") {
    return [
      snapCoordinateToScu(cursorM[0] - norm.boundsM[0] / 2, stepM),
      snapCoordinateToScu(cursorM[1] - norm.boundsM[1] / 2, stepM),
    ];
  }
  if (effectiveMode === "edge") {
    const [wM, hM] = norm.boundsM;
    return [
      snapCoordinateToScu(cursorM[0] - wM / 2, stepM),
      snapCoordinateToScu(cursorM[1] - hM / 2, stepM),
    ];
  }
  return [
    snapCoordinateToScu(cursorM[0], stepM),
    snapCoordinateToScu(cursorM[1], stepM),
  ];
}

function mergeHorizontalFirst(
  subCells: readonly ScuCell[],
): [number, number, number, number][] {
  if (subCells.length === 0) return [];
  const byRow = new Map<number, number[]>();
  for (const [sx, sy] of subCells) {
    let xs = byRow.get(sy);
    if (!xs) {
      xs = [];
      byRow.set(sy, xs);
    }
    xs.push(sx);
  }
  const rows = [...byRow.keys()].sort((a, b) => a - b);
  const active = new Map<string, [number, number, number, number]>();
  const finished: [number, number, number, number][] = [];

  for (const sy of rows) {
    const xs = byRow.get(sy)!.sort((a, b) => a - b);
    const rowRuns: [number, number][] = [];
    let start = xs[0];
    let prev = xs[0];
    for (let i = 1; i < xs.length; i++) {
      if (xs[i] === prev + 1) {
        prev = xs[i];
      } else {
        rowRuns.push([start, prev + 1]);
        start = xs[i];
        prev = xs[i];
      }
    }
    rowRuns.push([start, prev + 1]);

    const nextActive = new Map<string, [number, number, number, number]>();
    for (const [x0, x1] of rowRuns) {
      const spanKey = `${x0}:${x1}`;
      const existing = active.get(spanKey);
      if (existing && existing[3] === sy) {
        existing[3] = sy + 1;
        nextActive.set(spanKey, existing);
        active.delete(spanKey);
      } else {
        nextActive.set(spanKey, [x0, sy, x1, sy + 1]);
      }
    }
    for (const rect of active.values()) {
      finished.push(rect);
    }
    active.clear();
    for (const [k, v] of nextActive) {
      active.set(k, v);
    }
  }
  for (const rect of active.values()) {
    finished.push(rect);
  }
  return finished.sort(
    (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3],
  );
}

/**
 * Decompose an arbitrary set of integer 0.5 m sub-cells into a minimal deterministic set
 * of non-overlapping axis-aligned rectangles in plan metres (e.g. rect = 1, L-shape = 2,
 * H-shape = 3).
 */
export function mergeSubCellsToRectsM(
  subCells: readonly ScuCell[],
): [number, number, number, number][] {
  if (subCells.length === 0) return [];
  const horiz = mergeHorizontalFirst(subCells);
  const transposed = subCells.map(([x, y]): [number, number] => [y, x]);
  const vert = mergeHorizontalFirst(transposed)
    .map(([y0, x0, y1, x1]): [number, number, number, number] => [
      x0,
      y0,
      x1,
      y1,
    ])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
  const best = vert.length < horiz.length ? vert : horiz;
  return best.map(([x0, y0, x1, y1]): [number, number, number, number] => [
    x0 * SCU_QUARTER_CELL_M + 0,
    y0 * SCU_QUARTER_CELL_M + 0,
    x1 * SCU_QUARTER_CELL_M + 0,
    y1 * SCU_QUARTER_CELL_M + 0,
  ]);
}

function expandToSubCells(
  cells: readonly ScuCell[],
  originSubX: number,
  originSubY: number,
  span: 1 | 2,
): [number, number][] {
  const out: [number, number][] = [];
  for (const [cx, cy] of cells) {
    const baseX = originSubX + cx * span;
    const baseY = originSubY + cy * span;
    for (let dx = 0; dx < span; dx++) {
      for (let dy = 0; dy < span; dy++) {
        out.push([baseX + dx, baseY + dy]);
      }
    }
  }
  return sortCells(out);
}

/**
 * Project a modular SCU footprint mask to a concrete plan-space placement.
 * `originM` must lie on the canonical 0.5 m sub-cell lattice (1.0 m full-SCU origins are
 * always exact multiples of 0.5 m).
 */
export function placeScuFootprint(
  mask: ScuFootprintMask,
  originM: readonly [number, number],
  quarterTurns: QuarterTurn = 0,
): PlacedScuFootprint {
  if (
    !Number.isFinite(originM[0]) ||
    !Number.isFinite(originM[1]) ||
    !Number.isInteger(originM[0] * SCU_SUBCELLS_PER_METER) ||
    !Number.isInteger(originM[1] * SCU_SUBCELLS_PER_METER)
  ) {
    throw Error(
      `SCU placement origin [${originM[0]}, ${originM[1]}] must lie on the 0.5 m sub-cell lattice`,
    );
  }
  const rotated = rotateScuFootprint(mask, quarterTurns);
  const norm = normalizeScuFootprintMask(rotated);
  const originSubX = Math.round(originM[0] * SCU_SUBCELLS_PER_METER);
  const originSubY = Math.round(originM[1] * SCU_SUBCELLS_PER_METER);
  const span = scuSubCellSpan(rotated.scale);

  const occupiedSubCells = expandToSubCells(
    rotated.cells,
    originSubX,
    originSubY,
    span,
  );
  const clearanceSubCells = rotated.clearanceCells
    ? expandToSubCells(rotated.clearanceCells, originSubX, originSubY, span)
    : [];

  const occupiedRectsM = mergeSubCellsToRectsM(occupiedSubCells);
  const clearanceRectsM = mergeSubCellsToRectsM(clearanceSubCells);

  const ox = originM[0] + 0;
  const oy = originM[1] + 0;
  const aabbM: ScuRectM = [ox, oy, ox + norm.boundsM[0], oy + norm.boundsM[1]];
  const centerM: readonly [number, number] = [
    (aabbM[0] + aabbM[2]) / 2,
    (aabbM[1] + aabbM[3]) / 2,
  ];

  const allRects = [...occupiedRectsM, ...clearanceRectsM];
  const totalAabbM: ScuRectM = [
    Math.min(...allRects.map((r) => r[0])),
    Math.min(...allRects.map((r) => r[1])),
    Math.max(...allRects.map((r) => r[2])),
    Math.max(...allRects.map((r) => r[3])),
  ];

  return {
    mask: rotated,
    quarterTurns: (((quarterTurns % 4) + 4) % 4) as QuarterTurn,
    originM: [ox, oy],
    centerM,
    aabbM,
    totalAabbM,
    cellStepM: scuCellEdgeM(rotated.scale),
    occupiedScu: norm.occupiedScu,
    clearanceScu: norm.clearanceScu,
    occupiedSubCells,
    clearanceSubCells,
    occupiedRectsM,
    clearanceRectsM,
  };
}

/**
 * Exact integer sub-cell overlap test between two placed SCU footprints.
 * Distinguishes occupied-vs-occupied collision from occupied-vs-clearance conflict.
 * Concave pockets of L/H shapes do not collide unless an actual occupied/clearance sub-cell overlaps.
 */
export function scuPlacementsOverlap(
  a: PlacedScuFootprint,
  b: PlacedScuFootprint,
  options: { includeClearance?: boolean } = {},
): ScuOverlapReport {
  const includeClearance = options.includeClearance ?? true;
  const aOcc = new Set(a.occupiedSubCells.map(([x, y]) => cellKey(x, y)));
  const bOcc = new Set(b.occupiedSubCells.map(([x, y]) => cellKey(x, y)));

  const overlappingSubCells: [number, number][] = [];
  for (const [x, y] of b.occupiedSubCells) {
    if (aOcc.has(cellKey(x, y))) {
      overlappingSubCells.push([x, y]);
    }
  }

  const clearanceConflictSubCells: [number, number][] = [];
  if (includeClearance) {
    const seen = new Set<string>();
    for (const [x, y] of a.clearanceSubCells) {
      const k = cellKey(x, y);
      if (bOcc.has(k) && !seen.has(k)) {
        seen.add(k);
        clearanceConflictSubCells.push([x, y]);
      }
    }
    for (const [x, y] of b.clearanceSubCells) {
      const k = cellKey(x, y);
      if (aOcc.has(k) && !seen.has(k)) {
        seen.add(k);
        clearanceConflictSubCells.push([x, y]);
      }
    }
    clearanceConflictSubCells.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  }

  const occupiedOverlap = overlappingSubCells.length > 0;
  const clearanceConflict = clearanceConflictSubCells.length > 0;
  return {
    occupiedOverlap,
    clearanceConflict,
    collides: occupiedOverlap || (includeClearance && clearanceConflict),
    overlappingSubCells,
    clearanceConflictSubCells,
  };
}

// ------------------------------------------------------------------ preset builders

export interface ScuPresetOptions {
  readonly id?: string;
  readonly category?: ScuPlacementCategory;
  readonly scale?: ScuGridScale;
  readonly clearanceCells?: readonly ScuCell[];
  readonly snap?: ScuSnapMode;
  readonly allowedRotations?: readonly QuarterTurn[];
  readonly heightM?: number;
  readonly elevationM?: number;
  readonly envelopeM?: ScuEnvelopeM;
}

/** Build a rectangular SCU footprint mask (`widthCells x heightCells`). */
export function rectScuFootprint(
  widthCells: number,
  heightCells: number,
  options: ScuPresetOptions = {},
): ScuFootprintMask {
  if (
    !Number.isInteger(widthCells) ||
    !Number.isInteger(heightCells) ||
    widthCells < 1 ||
    heightCells < 1
  ) {
    throw Error(
      "Rectangular SCU footprint requires positive integer dimensions",
    );
  }
  const cells: [number, number][] = [];
  for (let x = 0; x < widthCells; x++) {
    for (let y = 0; y < heightCells; y++) {
      cells.push([x, y]);
    }
  }
  return readScuFootprintMask({
    ...(options.id !== undefined ? { id: options.id } : {}),
    category: options.category ?? "component",
    scale: options.scale ?? "1",
    cells,
    ...(options.clearanceCells
      ? { clearanceCells: options.clearanceCells }
      : {}),
    ...(options.snap !== undefined ? { snap: options.snap } : {}),
    ...(options.allowedRotations
      ? { allowedRotations: options.allowedRotations }
      : {}),
    ...(options.heightM !== undefined ? { heightM: options.heightM } : {}),
    ...(options.elevationM !== undefined
      ? { elevationM: options.elevationM }
      : {}),
    ...(options.envelopeM ? { envelopeM: options.envelopeM } : {}),
  });
}

export interface LShapeScuOptions extends ScuPresetOptions {
  /** Thickness of the vertical (+Y) leg along X (default 1). */
  readonly thicknessX?: number;
  /** Thickness of the horizontal (+X) leg along Y (default 1). */
  readonly thicknessY?: number;
}

/**
 * Build an L-shaped modular SCU footprint mask in canonical plan coordinates:
 * - Horizontal arm along +X: `[0..armX-1, 0..thicknessY-1]`
 * - Vertical arm along +Y: `[0..thicknessX-1, 0..armY-1]`
 * - Concave pocket at `[thicknessX..armX-1, thicknessY..armY-1]` remains free.
 */
export function lShapeScuFootprint(
  armX: number,
  armY: number,
  options: LShapeScuOptions = {},
): ScuFootprintMask {
  const thicknessX = options.thicknessX ?? 1;
  const thicknessY = options.thicknessY ?? 1;
  if (
    !Number.isInteger(armX) ||
    !Number.isInteger(armY) ||
    !Number.isInteger(thicknessX) ||
    !Number.isInteger(thicknessY) ||
    armX < 2 ||
    armY < 2 ||
    thicknessX < 1 ||
    thicknessY < 1 ||
    thicknessX >= armX ||
    thicknessY >= armY
  ) {
    throw Error(
      "L-shape SCU footprint requires armX >= 2, armY >= 2 and 1 <= thickness < arm",
    );
  }
  const seen = new Set<string>();
  const cells: [number, number][] = [];
  for (let x = 0; x < armX; x++) {
    for (let y = 0; y < armY; y++) {
      if (x < thicknessX || y < thicknessY) {
        const k = cellKey(x, y);
        if (!seen.has(k)) {
          seen.add(k);
          cells.push([x, y]);
        }
      }
    }
  }
  return readScuFootprintMask({
    ...(options.id !== undefined ? { id: options.id } : {}),
    category: options.category ?? "furniture",
    scale: options.scale ?? "1",
    cells,
    ...(options.clearanceCells
      ? { clearanceCells: options.clearanceCells }
      : {}),
    ...(options.snap !== undefined ? { snap: options.snap } : {}),
    ...(options.allowedRotations
      ? { allowedRotations: options.allowedRotations }
      : {}),
    ...(options.heightM !== undefined ? { heightM: options.heightM } : {}),
    ...(options.elevationM !== undefined
      ? { elevationM: options.elevationM }
      : {}),
    ...(options.envelopeM ? { envelopeM: options.envelopeM } : {}),
  });
}

export interface HShapeScuOptions extends ScuPresetOptions {
  /** Thickness of each vertical side column along X (default 1). */
  readonly legThickness?: number;
  /** Thickness of the center crossbar along Y (default 1). */
  readonly bridgeThickness?: number;
  /** Starting Y cell of the center crossbar (default centered). */
  readonly bridgeOffsetY?: number;
}

/**
 * Build an H-shaped modular SCU footprint mask in canonical plan coordinates:
 * - Twin side legs along Y at `x in [0..legThickness-1]` and `[width-legThickness..width-1]`
 * - Crossbar connecting them at `y in [bridgeOffsetY..bridgeOffsetY+bridgeThickness-1]`
 * - Both upper and lower central alcoves remain free concave pockets.
 */
export function hShapeScuFootprint(
  width: number,
  height: number,
  options: HShapeScuOptions = {},
): ScuFootprintMask {
  const legThickness = options.legThickness ?? 1;
  const bridgeThickness = options.bridgeThickness ?? 1;
  const bridgeOffsetY =
    options.bridgeOffsetY ?? Math.floor((height - bridgeThickness) / 2);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    !Number.isInteger(legThickness) ||
    !Number.isInteger(bridgeThickness) ||
    !Number.isInteger(bridgeOffsetY) ||
    width < 3 ||
    height < 3 ||
    legThickness < 1 ||
    legThickness * 2 >= width ||
    bridgeThickness < 1 ||
    bridgeOffsetY < 1 ||
    bridgeOffsetY + bridgeThickness >= height
  ) {
    throw Error(
      "H-shape SCU footprint requires width >= 3, height >= 3, distinct legs and interior crossbar",
    );
  }
  const cells: [number, number][] = [];
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      const inLeftLeg = x < legThickness;
      const inRightLeg = x >= width - legThickness;
      const inBridge =
        y >= bridgeOffsetY && y < bridgeOffsetY + bridgeThickness;
      if (inLeftLeg || inRightLeg || inBridge) {
        cells.push([x, y]);
      }
    }
  }
  return readScuFootprintMask({
    ...(options.id !== undefined ? { id: options.id } : {}),
    category: options.category ?? "component",
    scale: options.scale ?? "1",
    cells,
    ...(options.clearanceCells
      ? { clearanceCells: options.clearanceCells }
      : {}),
    ...(options.snap !== undefined ? { snap: options.snap } : {}),
    ...(options.allowedRotations
      ? { allowedRotations: options.allowedRotations }
      : {}),
    ...(options.heightM !== undefined ? { heightM: options.heightM } : {}),
    ...(options.elevationM !== undefined
      ? { elevationM: options.elevationM }
      : {}),
    ...(options.envelopeM ? { envelopeM: options.envelopeM } : {}),
  });
}

export interface DoorScuOptions extends Omit<ScuPresetOptions, "category"> {
  /** Frame depth in cells perpendicular to the door span (default 1). */
  readonly depthCells?: number;
  /** Keep-clear approach depth on each side of the door in cells (default 1). */
  readonly approachDepthCells?: number;
}

/**
 * Build a modular SCU door footprint with bilateral keep-clear approach cells.
 * At `quarterTurns = 0`, the door opening runs along +X (`spanCells`) with approach
 * clearance on both `-Y` and `+Y` sides.
 */
export function doorScuFootprint(
  spanCells = 2,
  options: DoorScuOptions = {},
): ScuFootprintMask {
  const depthCells = options.depthCells ?? 1;
  const approachDepthCells = options.approachDepthCells ?? 1;
  if (
    !Number.isInteger(spanCells) ||
    spanCells < 1 ||
    !Number.isInteger(depthCells) ||
    depthCells < 1 ||
    !Number.isInteger(approachDepthCells) ||
    approachDepthCells < 0
  ) {
    throw Error(
      "Door SCU footprint requires positive span/depth and non-negative approach",
    );
  }
  const cells: [number, number][] = [];
  const clearanceCells: [number, number][] = [];
  for (let x = 0; x < spanCells; x++) {
    for (let y = 0; y < depthCells; y++) {
      cells.push([x, y]);
    }
    for (let d = 1; d <= approachDepthCells; d++) {
      clearanceCells.push([x, -d]);
      clearanceCells.push([x, depthCells - 1 + d]);
    }
  }
  return readScuFootprintMask({
    ...(options.id !== undefined ? { id: options.id } : {}),
    category: "door",
    scale: options.scale ?? "1",
    cells,
    ...(clearanceCells.length > 0 ? { clearanceCells } : {}),
    snap: options.snap ?? "edge",
    ...(options.allowedRotations
      ? { allowedRotations: options.allowedRotations }
      : {}),
    ...(options.heightM !== undefined ? { heightM: options.heightM } : {}),
    ...(options.elevationM !== undefined
      ? { elevationM: options.elevationM }
      : {}),
    ...(options.envelopeM ? { envelopeM: options.envelopeM } : {}),
  });
}

/**
 * Convert a local `[widthM, depthM]` envelope to the smallest enclosing rectangle of
 * ¼ SCU (`0.5 m x 0.5 m`) cells. Matches the Shipyard `scuSize` convention.
 */
export function scuEnclosingSizeM(
  sizeM: readonly [number, number],
): [number, number] {
  const [width, depth] = sizeM;
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(depth) ||
    width <= 0 ||
    depth <= 0
  ) {
    throw Error("SCU envelope dimensions must be positive finite numbers");
  }
  return [
    Math.max(
      SCU_QUARTER_CELL_M,
      Math.ceil((width - 1e-6) * SCU_SUBCELLS_PER_METER) /
        SCU_SUBCELLS_PER_METER,
    ),
    Math.max(
      SCU_QUARTER_CELL_M,
      Math.ceil((depth - 1e-6) * SCU_SUBCELLS_PER_METER) /
        SCU_SUBCELLS_PER_METER,
    ),
  ];
}

/**
 * Snap a centre point `[x, y]` so all four corners of a quarter-turn-rotated ¼ SCU
 * rectangle align to the 0.5 m grid (odd half-cell counts produce quarter-metre centres).
 * Rejects non-finite inputs and off-axis yaw (must align to a 90° quarter turn).
 * Matches the Shipyard `scuCentre` convention.
 */
export function scuSnappedCenterM(
  at: readonly [number, number],
  sizeM: readonly [number, number],
  yawRad: number,
): [number, number] {
  if (!Number.isFinite(at[0]) || !Number.isFinite(at[1])) {
    throw Error("SCU centre snap requires finite coordinates");
  }
  const rot = resolveScuQuarterTurns({ yawRad });
  if (!rot.ok) {
    throw Error(rot.reason);
  }
  const [a, b] = scuEnclosingSizeM(sizeM);
  const [w, d] = rot.quarterTurns % 2 === 1 ? [b, a] : [a, b];
  return [
    (Math.round(SCU_SUBCELLS_PER_METER * at[0] - w) + w) /
      SCU_SUBCELLS_PER_METER +
      0,
    (Math.round(SCU_SUBCELLS_PER_METER * at[1] - d) + d) /
      SCU_SUBCELLS_PER_METER +
      0,
  ];
}

/**
 * Build an arbitrary polyomino SCU footprint from ASCII diagram rows.
 * Row 0 is top (`+Y`), last row is bottom (`y = 0`), column 0 is left (`x = 0`).
 * Legend: `'#'` = occupied, `'c'` / `'C'` = clearance, `'.'` / `' '` = empty.
 */
export function scuFootprintFromAscii(
  rows: readonly string[],
  options: Omit<ScuPresetOptions, "clearanceCells"> = {},
): ScuFootprintMask {
  if (!rows.length) {
    throw Error("ASCII SCU footprint requires at least one row");
  }
  const cells: [number, number][] = [];
  const clearanceCells: [number, number][] = [];
  const rowCount = rows.length;
  for (let r = 0; r < rowCount; r++) {
    const line = rows[r];
    const y = rowCount - 1 - r;
    for (let x = 0; x < line.length; x++) {
      const ch = line[x];
      if (ch === "#") {
        cells.push([x, y]);
      } else if (ch === "c" || ch === "C") {
        clearanceCells.push([x, y]);
      } else if (ch !== "." && ch !== " ") {
        throw Error(
          `Unsupported ASCII SCU cell marker '${ch}' at row ${r}, col ${x}`,
        );
      }
    }
  }
  return readScuFootprintMask({
    ...(options.id !== undefined ? { id: options.id } : {}),
    category: options.category ?? "component",
    scale: options.scale ?? "1",
    cells,
    ...(clearanceCells.length > 0 ? { clearanceCells } : {}),
    ...(options.snap !== undefined ? { snap: options.snap } : {}),
    ...(options.allowedRotations
      ? { allowedRotations: options.allowedRotations }
      : {}),
    ...(options.heightM !== undefined ? { heightM: options.heightM } : {}),
    ...(options.elevationM !== undefined
      ? { elevationM: options.elevationM }
      : {}),
    ...(options.envelopeM ? { envelopeM: options.envelopeM } : {}),
  });
}
