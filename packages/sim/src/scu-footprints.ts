/**
 * Shared simulation & authority modular SCU placement engine (issue #188).
 *
 * Re-exports the pure SCU footprint schema, preset builders, rotation and snapping helpers
 * from `@sidereal/content/scu-footprints` and adds prefab-aware context building, mask-exact
 * placement validation (components, doors, furniture and cargo, including L/H polyomino shapes
 * and concave pocket nesting), dashboard cursor snapping, and ship-local `DeckObstacle`
 * conversion for `compileDeckCollision`.
 *
 * Single source of truth: `apps/dashboard` ghost previews and `packages/world` reducers both
 * evaluate placement legality against these exact rules.
 */
import {
  CARGO_CONTAINER_SPECS,
  isCargoContainerSizeClass,
  type CargoContainerSpec,
} from "@sidereal/content/cargo-containers";
import {
  G,
  TEXEL,
  insideOutline,
  type EdgeTypeId,
  type Outline,
  type Pt,
  type QuarterTurn,
} from "@sidereal/content/construction-grammar";
import {
  FIXTURE_WALL_GAP_M,
  PREFAB_FIXTURE_DESIGNS,
  buttonApproachRect,
  deckApproachZones,
  deckVolume,
  deriveInterior,
  fixtureDesignTexels,
  fixtureSize,
  logicWallPlacement,
  mountClearanceRects,
  mountOccupiedRects,
  placeMount,
  planRectsOverlap,
  prefabOrigin,
  roomCells,
  type PrefabComponentCatalog,
  type PrefabComponentSpec,
  type PrefabEdge,
  type PrefabFixture,
  type PrefabFixtureDesign,
  type PrefabRoom,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import {
  SCU_CELL_M,
  SCU_QUARTER_CELL_M,
  SCU_SUBCELLS_PER_METER,
  defaultScuSnapMode,
  doorScuFootprint,
  isOriginOnScuGrid,
  isRotationAllowed,
  normalizeScuFootprintMask,
  placeScuFootprint,
  quarterTurnsFromFaceNormal,
  readScuFootprintMask,
  rectScuFootprint,
  resolveScuQuarterTurns,
  scuCellEdgeM,
  scuFootprintMasksEqual,
  scuPlacementsOverlap,
  snapScuPlacementOrigin,
  type PlacedScuFootprint,
  type ScuEnvelopeM,
  type ScuFootprintMask,
  type ScuGridScale,
  type ScuPlacementCategory,
  type ScuRectM,
  type ScuSnapMode,
} from "@sidereal/content/scu-footprints";
import { fleetAccessPhysicalGeometry } from "@sidereal/content/prefabs";
import { ROOM_PROPS } from "@sidereal/content/ship-furniture";
import type {
  DeckCollisionFrame,
  DeckObstacle,
} from "./construction-collision";
import { positiveOverlap } from "./layout-geometry";
import {
  shipDraftFurnishingPolygonPlan,
  type ShipDraftFurnishing,
} from "./ship-draft-ops";

export * from "@sidereal/content/scu-footprints";

/**
 * Default authoritative design catalog populated from `@sidereal/content/ship-furniture`'s
 * `ROOM_PROPS` (using the confirmed owner ¼ SCU = 0.5 m x 0.5 m convention).
 */
export const DEFAULT_SCU_DESIGN_CATALOG: readonly ScuDesignEnvelope[] =
  Object.freeze(
    ROOM_PROPS.map((prop) => ({
      id: prop.id,
      size: prop.size,
      category: "furniture" as const,
      scale: "0.25" as const,
      snap: "quarter" as const,
    })),
  );

const EPS = 1e-6;

export type ScuPlacementErrorCode =
  | "invalid_mask"
  | "inconsistent_rotation"
  | "disallowed_rotation"
  | "design_footprint_mismatch"
  | "off_grid"
  | "no_deck"
  | "outside_hull"
  | "outside_room"
  | "straddles_rooms"
  | "unsupported_floor"
  | "wall_clearance"
  | "blocks_approach"
  | "overlap"
  | "clearance_conflict"
  | "collision_frame_blocked"
  | "door_invalid_edge";

/**
 * Authoritative design envelope entry (structurally compatible with `ROOM_PROPS` entries
 * `{ id, size }` as well as authored SCU mask overrides).
 */
export interface ScuDesignEnvelope {
  readonly id: string;
  /** Local [widthM, depthM] mesh envelope in metres at quarterTurns = 0. */
  readonly size: readonly [number, number];
  /** Optional authoritative non-rectangular mask (e.g. L/H shape) for this design. */
  readonly scuFootprint?: ScuFootprintMask;
  readonly category?: ScuPlacementCategory;
  readonly scale?: ScuGridScale;
  readonly snap?: ScuSnapMode;
}

export interface ScuExistingPlacement {
  readonly id: string;
  readonly category: ScuPlacementCategory;
  readonly placed?: PlacedScuFootprint;
  readonly rectsM?: readonly ScuRectM[];
  readonly polygonsM?: readonly (readonly [number, number][])[];
  readonly clearanceRectsM?: readonly ScuRectM[];
}

export interface ScuApproachZone {
  readonly id: string;
  readonly rect: ScuRectM;
}

export interface ScuBlockingSegment {
  readonly a: Pt;
  readonly b: Pt;
}

export interface ScuDeckPlacementContext {
  readonly deckIndex: number;
  readonly outline?: Outline | null;
  /** Walkable full 1 m cells keyed by `"x,y"`. */
  readonly walkableCells: ReadonlySet<string>;
  readonly rooms: readonly Pick<PrefabRoom, "id" | "label" | "type" | "rect">[];
  readonly approachZones: readonly ScuApproachZone[];
  readonly existing: readonly ScuExistingPlacement[];
  /** Interior partition walls & non-walkable edges in plan metres (flush contact legal; cutting interior rejected). */
  readonly blockingSegments?: readonly ScuBlockingSegment[];
  readonly collisionFrame?: DeckCollisionFrame;
  readonly origin?: readonly [number, number];
  /** Optional authoritative design catalog override (falls back to `DEFAULT_SCU_DESIGN_CATALOG` / `ROOM_PROPS`). */
  readonly designCatalog?: readonly ScuDesignEnvelope[];
  /** Optional component catalog for verifying component design footprints. */
  readonly catalog?: PrefabComponentCatalog;
}

export interface ScuPlacementCandidate {
  /** Existing placement ID to ignore when validating a move/rotate. */
  readonly id?: string;
  /** Optional design/object ID (e.g. `ROOM_PROPS` id, `PREFAB_FIXTURE_DESIGNS`, cargo or component id). */
  readonly designId?: string;
  readonly mask: ScuFootprintMask;
  /** Plan-space min corner of the rotated occupied bounding box `[x, y]` (metres). */
  readonly originM: readonly [number, number];
  readonly quarterTurns?: QuarterTurn;
  /** Optional yaw in radians; when provided, MUST be orthogonal and match `quarterTurns`. */
  readonly yaw?: number;
  /** Optional snap policy override (defaults to `defaultScuSnapMode(mask)`). */
  readonly snap?: ScuSnapMode;
  /** Require all occupied sub-cells to lie inside one room (default true except doors). */
  readonly requireSingleRoom?: boolean;
  /** Optional minimum gap (m) from the host room's bounding walls (e.g. `FIXTURE_WALL_GAP_M`). */
  readonly wallGapM?: number;
  /** Check occupied-vs-clearance conflicts against existing placements (default true). */
  readonly checkClearance?: boolean;
  /** Require all clearance sub-cells to lie on full walkable floor (default true for doors). */
  readonly requireClearanceOnFloor?: boolean;
}

export interface ScuPlacementValidationOk {
  readonly ok: true;
  readonly placed: PlacedScuFootprint;
  readonly roomId: string | null;
  readonly collidingIds: readonly [];
}

export interface ScuPlacementValidationError {
  readonly ok: false;
  readonly code: ScuPlacementErrorCode;
  readonly reason: string;
  readonly placed?: PlacedScuFootprint;
  readonly roomId?: string | null;
  readonly collidingIds: readonly string[];
}

export type ScuPlacementValidationResult =
  ScuPlacementValidationOk | ScuPlacementValidationError;

export interface ScuSnapPlacementResult {
  readonly originM: readonly [number, number];
  readonly quarterTurns: QuarterTurn;
  readonly placed: PlacedScuFootprint;
  readonly check: ScuPlacementValidationResult;
}

export interface ScuDoorSnapResult {
  readonly a: readonly [number, number];
  readonly b: readonly [number, number];
  readonly horizontal: boolean;
  readonly placed: PlacedScuFootprint;
  readonly check: ScuPlacementValidationResult;
}

export interface PrefabScuContextOptions {
  readonly deckIndex?: number;
  readonly furnishings?: readonly ShipDraftFurnishing[];
  readonly ignoreIds?: readonly string[];
  readonly extraExisting?: readonly ScuExistingPlacement[];
  readonly collisionFrame?: DeckCollisionFrame;
  /** Optional authoritative design catalog (e.g. `ROOM_PROPS`) for mask envelope enforcement. */
  readonly designCatalog?: readonly ScuDesignEnvelope[];
}

function rectsAnyOverlap(
  a: readonly ScuRectM[],
  b: readonly ScuRectM[],
): boolean {
  for (const ra of a) {
    for (const rb of b) {
      if (
        planRectsOverlap(
          ra as [number, number, number, number],
          rb as [number, number, number, number],
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

function rectToPlanPoly(r: ScuRectM): [number, number][] {
  return [
    [r[0], r[1]],
    [r[2], r[1]],
    [r[2], r[3]],
    [r[0], r[3]],
  ];
}

function rectsOverlapPolygons(
  rects: readonly ScuRectM[],
  polygons: readonly (readonly [number, number][])[],
): boolean {
  for (const rect of rects) {
    const rectPoly = rectToPlanPoly(rect);
    for (const poly of polygons) {
      if (positiveOverlap(rectPoly, poly as [number, number][])) {
        return true;
      }
    }
  }
  return false;
}

function segmentIntersectsRectInterior(a: Pt, b: Pt, r: ScuRectM): boolean {
  const poly = rectToPlanPoly(r);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  let tMin = 0;
  let tMax = 1;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const ex = q[0] - p[0];
    const ey = q[1] - p[1];
    const len = Math.hypot(ex, ey);
    if (len <= EPS) continue;
    const nx = -ey;
    const ny = ex;
    const num = nx * (a[0] - p[0]) + ny * (a[1] - p[1]);
    const den = nx * dx + ny * dy;
    const margin = EPS * len;
    if (Math.abs(den) <= 1e-12) {
      if (num <= margin) return false;
      continue;
    }
    const tEdge = (margin - num) / den;
    if (den > 0) tMin = Math.max(tMin, tEdge);
    else tMax = Math.min(tMax, tEdge);
    if (tMin >= tMax - 1e-9) return false;
  }
  return tMax > tMin + 1e-9;
}

function rectToShipPoly(
  origin: readonly [number, number],
  r: ScuRectM,
): [number, number][] {
  const [ox, oy] = origin;
  const x0 = -(r[3] - oy) + 0;
  const x1 = -(r[1] - oy) + 0;
  const y0 = r[0] - ox + 0;
  const y1 = r[2] - ox + 0;
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

// ------------------------------------------------------------------ compatibility & adapters

export interface ScuDesignLookupOptions {
  readonly designCatalog?: readonly ScuDesignEnvelope[];
  readonly catalog?: PrefabComponentCatalog;
}

/**
 * Derive an authoritative grid-aligned rectangular SCU footprint enclosing a local
 * `[widthM, depthM]` mesh envelope at `quarterTurns = 0`.
 */
export function scuFootprintFromDesignEnvelope(
  designId: string,
  sizeM: readonly [number, number],
  options: {
    readonly category?: ScuPlacementCategory;
    readonly scale?: ScuGridScale;
    readonly snap?: ScuSnapMode;
  } = {},
): ScuFootprintMask {
  const scale: ScuGridScale = options.scale ?? "0.25";
  const stepM = scuCellEdgeM(scale);
  const cellsX = Math.max(1, Math.ceil((sizeM[0] - EPS) / stepM));
  const cellsY = Math.max(1, Math.ceil((sizeM[1] - EPS) / stepM));
  return rectScuFootprint(cellsX, cellsY, {
    id: designId,
    category: options.category ?? "furniture",
    scale,
    snap: options.snap ?? (scale === "0.25" ? "quarter" : "full"),
  });
}

function resolveKnownDesign(
  designId: string,
  options: ScuDesignLookupOptions = {},
):
  | {
      readonly kind: "explicit-mask";
      readonly mask: ScuFootprintMask;
    }
  | {
      readonly kind: "envelope";
      readonly sizeM: readonly [number, number];
      readonly category: ScuPlacementCategory;
      readonly scale: ScuGridScale;
      readonly snap: ScuSnapMode;
    }
  | null {
  const custom =
    options.designCatalog?.find((entry) => entry.id === designId) ??
    DEFAULT_SCU_DESIGN_CATALOG.find((entry) => entry.id === designId);
  if (custom) {
    if (custom.scuFootprint) {
      return {
        kind: "explicit-mask",
        mask: readScuFootprintMask(custom.scuFootprint, `design.${designId}`),
      };
    }
    return {
      kind: "envelope",
      sizeM: custom.size,
      category: custom.category ?? "furniture",
      scale: custom.scale ?? "0.25",
      snap: custom.snap ?? "quarter",
    };
  }
  if ((PREFAB_FIXTURE_DESIGNS as readonly string[]).includes(designId)) {
    const [wT, dT] = fixtureDesignTexels(designId as PrefabFixtureDesign);
    return {
      kind: "envelope",
      sizeM: [wT * TEXEL, dT * TEXEL],
      category: "furniture",
      scale: "0.25",
      snap: "quarter",
    };
  }
  if (isCargoContainerSizeClass(designId)) {
    const spec = CARGO_CONTAINER_SPECS[designId];
    return {
      kind: "explicit-mask",
      mask: scuFootprintFromCargoContainer(spec),
    };
  }
  const comp = options.catalog?.get(designId);
  if (comp) {
    return {
      kind: "explicit-mask",
      mask: scuFootprintFromComponent(comp),
    };
  }
  return null;
}

/**
 * Derive the authoritative SCU footprint mask for a known design (`designCatalog` /
 * `ROOM_PROPS`, `PREFAB_FIXTURE_DESIGNS`, `CARGO_CONTAINER_SPECS`, or `PrefabComponentCatalog`).
 * Returns `null` when `designId` is not registered in any known catalog.
 */
export function deriveAuthoritativeScuFootprint(
  designId: string,
  options: ScuDesignLookupOptions = {},
): ScuFootprintMask | null {
  const resolved = resolveKnownDesign(designId, options);
  if (!resolved) return null;
  if (resolved.kind === "explicit-mask") return resolved.mask;
  return scuFootprintFromDesignEnvelope(designId, resolved.sizeM, {
    category: resolved.category,
    scale: resolved.scale,
    snap: resolved.snap,
  });
}

/**
 * Verify that a supplied SCU footprint mask cannot shrink below or contradict the
 * authoritative mesh envelope of a known design (`ROOM_PROPS`, `PREFAB_FIXTURE_DESIGNS`,
 * cargo container, or ship component). Prevents a smaller client mask from letting a
 * larger mesh overlap walls, doors, or neighbouring objects.
 */
export function verifyScuFootprintForDesign(
  designId: string,
  suppliedMask: ScuFootprintMask,
  options: ScuDesignLookupOptions = {},
):
  | { readonly ok: true; readonly authoritative: boolean }
  | { readonly ok: false; readonly reason: string } {
  let canonical: ScuFootprintMask;
  try {
    canonical = readScuFootprintMask(suppliedMask, `design.${designId}`);
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
  const resolved = resolveKnownDesign(designId, options);
  if (!resolved) return { ok: true, authoritative: false };
  if (resolved.kind === "explicit-mask") {
    if (!scuFootprintMasksEqual(canonical, resolved.mask)) {
      return {
        ok: false,
        reason: `Supplied SCU footprint does not match authoritative mask for design ${designId}`,
      };
    }
    return { ok: true, authoritative: true };
  }
  const [reqW, reqD] = resolved.sizeM;
  const reqSubX = Math.max(1, Math.ceil((reqW - EPS) * SCU_SUBCELLS_PER_METER));
  const reqSubY = Math.max(1, Math.ceil((reqD - EPS) * SCU_SUBCELLS_PER_METER));
  const placed = placeScuFootprint(canonical, [0, 0], 0);
  const occSet = new Set(placed.occupiedSubCells.map(([x, y]) => `${x},${y}`));
  for (let sx = 0; sx < reqSubX; sx++) {
    for (let sy = 0; sy < reqSubY; sy++) {
      if (!occSet.has(`${sx},${sy}`)) {
        return {
          ok: false,
          reason: `Supplied SCU footprint for ${designId} does not cover its authoritative ${reqW}x${reqD} m envelope`,
        };
      }
    }
  }
  return { ok: true, authoritative: true };
}

/**
 * Verify that an authored component SCU footprint stays compatible with its declared
 * `mount.cells` and 3D `envelopeM` without mutating actuator or envelope physics.
 */
export function validateScuComponentEnvelopeCompatibility(
  mask: ScuFootprintMask,
  cells: readonly [number, number],
  envelopeM?: ScuEnvelopeM,
): { ok: true } | { ok: false; reason: string } {
  let norm;
  try {
    norm = normalizeScuFootprintMask(mask);
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
  const maxPlanX = Math.max(1, cells[1]);
  const maxPlanY = Math.max(1, cells[0]);
  if (norm.boundsM[0] > maxPlanX + EPS || norm.boundsM[1] > maxPlanY + EPS) {
    return {
      ok: false,
      reason: `SCU footprint extent ${norm.boundsM[0]}x${norm.boundsM[1]} m exceeds component cells ${maxPlanX}x${maxPlanY} m`,
    };
  }
  if (envelopeM) {
    const [lo, hi] = envelopeM;
    const envAcross = hi[0] - lo[0];
    const envFore = hi[1] - lo[1];
    const envZ = hi[2] - lo[2];
    if (norm.mask.heightM !== undefined && norm.mask.heightM > envZ + 0.05) {
      return {
        ok: false,
        reason: `SCU footprint height ${norm.mask.heightM} m exceeds component envelope Z (${envZ.toFixed(2)} m)`,
      };
    }
    if (
      norm.boundsM[0] > Math.max(maxPlanX, Math.ceil(envFore * 2) / 2) + EPS ||
      norm.boundsM[1] > Math.max(maxPlanY, Math.ceil(envAcross * 2) / 2) + EPS
    ) {
      return {
        ok: false,
        reason: `SCU footprint extent exceeds component envelope bounds`,
      };
    }
  }
  return { ok: true };
}

/**
 * Derive or return the canonical SCU footprint mask for a ship component spec.
 * When `spec.scuFootprint` is authored (e.g. L/H shape), it is returned verbatim;
 * otherwise a compatible rectangular `1 SCU` mask matching `spec.cells` is generated.
 */
export function scuFootprintFromComponent(
  spec: Pick<
    PrefabComponentSpec,
    "id" | "cells" | "heightTexels" | "scuFootprint"
  >,
): ScuFootprintMask {
  if (spec.scuFootprint) {
    return readScuFootprintMask(spec.scuFootprint, `component.${spec.id}`);
  }
  const planX = Math.max(1, Math.round(spec.cells[1]));
  const planY = Math.max(1, Math.round(spec.cells[0]));
  return rectScuFootprint(planX, planY, {
    id: spec.id,
    category: "component",
    scale: "1",
    snap: "quarter",
    heightM: Math.max(TEXEL, spec.heightTexels * TEXEL),
  });
}

/**
 * Derive a quarter-SCU (`0.25 SCU = 0.5 m x 0.5 m`) bounding mask for a legacy `PrefabFixture`.
 */
export function scuFootprintFromPrefabFixture(
  fixture: Pick<PrefabFixture, "id" | "design" | "facing">,
): ScuFootprintMask {
  const [w, d] = fixtureSize(fixture);
  const cellsX = Math.max(1, Math.ceil((w - EPS) / SCU_QUARTER_CELL_M));
  const cellsY = Math.max(1, Math.ceil((d - EPS) / SCU_QUARTER_CELL_M));
  return rectScuFootprint(cellsX, cellsY, {
    id: fixture.design,
    category: "furniture",
    scale: "0.25",
    snap: "quarter",
  });
}

/**
 * Project an axis-aligned interior `PrefabEdge` door into a `PlacedScuFootprint`
 * with bilateral approach clearance cells.
 */
export function scuFootprintFromPrefabDoor(
  edge: Pick<PrefabEdge, "id" | "a" | "b" | "type">,
): PlacedScuFootprint {
  const horizontal = edge.a[1] === edge.b[1];
  const span = Math.max(
    1,
    Math.round(
      horizontal
        ? Math.abs(edge.b[0] - edge.a[0])
        : Math.abs(edge.b[1] - edge.a[1]),
    ),
  );
  const loX = Math.min(edge.a[0], edge.b[0]);
  const loY = Math.min(edge.a[1], edge.b[1]);
  // Represent the door on the ¼ SCU (0.5 m) lattice: 0.5 m frame each side of the wall edge
  // (`depthCells: 2` -> 1.0 m straddling the wall) plus 0.5 m approach clearance each side
  // (`approachDepthCells: 1` -> 1.0 m total per side, enclosing `DOOR_APPROACH_DEPTH_M = 0.7 m`
  // while remaining valid on 1 m wide corridors).
  const mask = doorScuFootprint(span * 2, {
    id: edge.id,
    scale: "0.25",
    depthCells: 2,
    approachDepthCells: 1,
    snap: "edge",
  });
  const qt: QuarterTurn = horizontal ? 0 : 1;
  const originM: [number, number] = horizontal
    ? [loX, loY - SCU_QUARTER_CELL_M]
    : [loX - SCU_QUARTER_CELL_M, loY];
  return placeScuFootprint(mask, originM, qt);
}

/** Derive a `1 SCU` modular mask for a `CargoContainerSpec` (`S`, `M`, `L`). */
export function scuFootprintFromCargoContainer(
  spec: Pick<
    CargoContainerSpec,
    "sizeClass" | "footprintCellsX" | "footprintCellsY"
  > & { readonly heightM?: number },
): ScuFootprintMask {
  return rectScuFootprint(spec.footprintCellsX, spec.footprintCellsY, {
    id: `cargo.${spec.sizeClass.toLowerCase()}`,
    category: "cargo",
    scale: "1",
    snap: "full",
    ...(spec.heightM !== undefined ? { heightM: spec.heightM } : {}),
  });
}

/**
 * Convert a placed SCU footprint (including non-rectangular L/H shapes) into minimal
 * convex ship-local `DeckObstacle[]` polygons ready for `compileDeckCollision`.
 */
export function scuPlacementToDeckObstacles(
  id: string,
  definitionId: string,
  placed: PlacedScuFootprint,
  docOrOrigin: ShipPrefabDocumentV1 | readonly [number, number],
): DeckObstacle[] {
  const origin: readonly [number, number] = Array.isArray(docOrOrigin)
    ? (docOrOrigin as readonly [number, number])
    : prefabOrigin(docOrOrigin as ShipPrefabDocumentV1);
  return placed.occupiedRectsM.map((rect, index) => ({
    id: placed.occupiedRectsM.length === 1 ? `scu:${id}` : `scu:${id}:${index}`,
    definitionId: definitionId.slice(0, 128),
    vertices: rectToShipPoly(origin, rect),
  }));
}

// ------------------------------------------------------------------ core validator

/**
 * Pure, deterministic placement validation for modular SCU footprints across components,
 * doors, furniture and cargo. Checks mask schema, rotation rules, grid snap, hull outline,
 * walkable floor coverage per occupied sub-cell, single-room containment, wall gap,
 * approach clearance, exact mask-to-mask overlap (supporting concave pocket nesting), and
 * optional `DeckCollisionFrame` obstacles.
 */
export function validateScuPlacement(
  candidate: ScuPlacementCandidate,
  context: ScuDeckPlacementContext,
): ScuPlacementValidationResult {
  let normalizedMask: ScuFootprintMask;
  try {
    normalizedMask = readScuFootprintMask(candidate.mask);
  } catch (error) {
    return {
      ok: false,
      code: "invalid_mask",
      reason: String(error),
      collidingIds: [],
    };
  }

  const rot = resolveScuQuarterTurns({
    yawRad: candidate.yaw,
    quarterTurns: candidate.quarterTurns,
  });
  if (!rot.ok) {
    return {
      ok: false,
      code: "inconsistent_rotation",
      reason: rot.reason,
      collidingIds: [],
    };
  }
  const qt = rot.quarterTurns;
  if (!isRotationAllowed(normalizedMask, qt)) {
    return {
      ok: false,
      code: "disallowed_rotation",
      reason: `Rotation ${qt} is not allowed for footprint ${normalizedMask.id ?? normalizedMask.category}`,
      collidingIds: [],
    };
  }

  if (candidate.designId !== undefined) {
    const designCheck = verifyScuFootprintForDesign(
      candidate.designId,
      normalizedMask,
      {
        designCatalog: context.designCatalog,
        catalog: context.catalog,
      },
    );
    if (!designCheck.ok) {
      return {
        ok: false,
        code: "design_footprint_mismatch",
        reason: designCheck.reason,
        collidingIds: [],
      };
    }
  }

  const effectiveSnap = candidate.snap ?? defaultScuSnapMode(normalizedMask);
  if (
    !isOriginOnScuGrid(candidate.originM, normalizedMask.scale, effectiveSnap)
  ) {
    return {
      ok: false,
      code: "off_grid",
      reason: `Origin [${candidate.originM[0]}, ${candidate.originM[1]}] is not snapped to the ${effectiveSnap} SCU grid`,
      collidingIds: [],
    };
  }

  const placed = placeScuFootprint(normalizedMask, candidate.originM, qt);

  // 1. Hull outline & full walkable floor support per occupied 0.5 m sub-cell.
  const subStep = SCU_QUARTER_CELL_M;
  const inset = 0.05;
  for (const [sx, sy] of placed.occupiedSubCells) {
    const x0 = sx * subStep;
    const y0 = sy * subStep;
    const x1 = x0 + subStep;
    const y1 = y0 + subStep;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    if (context.outline) {
      const samplePts: Pt[] = [
        [cx, cy],
        [x0 + inset, y0 + inset],
        [x1 - inset, y0 + inset],
        [x1 - inset, y1 - inset],
        [x0 + inset, y1 - inset],
      ];
      if (
        !samplePts.every(([px, py]) => insideOutline(context.outline!, px, py))
      ) {
        return {
          ok: false,
          code: "outside_hull",
          reason: `Footprint extends outside deck ${context.deckIndex} hull outline`,
          placed,
          collidingIds: [],
        };
      }
    }
    if (!context.walkableCells.has(`${Math.floor(cx)},${Math.floor(cy)}`)) {
      return {
        ok: false,
        code: "unsupported_floor",
        reason: `Footprint requires full walkable floor cells on deck ${context.deckIndex}`,
        placed,
        collidingIds: [],
      };
    }
  }

  // 2. Optional clearance-cell walkable floor requirement (default true for doors).
  const requireClearanceOnFloor =
    candidate.requireClearanceOnFloor ?? normalizedMask.category === "door";
  if (requireClearanceOnFloor) {
    for (const [sx, sy] of placed.clearanceSubCells) {
      const cx = (sx + 0.5) * subStep;
      const cy = (sy + 0.5) * subStep;
      if (
        (context.outline && !insideOutline(context.outline, cx, cy)) ||
        !context.walkableCells.has(`${Math.floor(cx)},${Math.floor(cy)}`)
      ) {
        return {
          ok: false,
          code: "unsupported_floor",
          reason: `Footprint clearance requires full walkable floor on deck ${context.deckIndex}`,
          placed,
          collidingIds: [],
        };
      }
    }
  }

  // 3. Single-room containment & optional wall gap.
  const requireSingleRoom =
    candidate.requireSingleRoom ?? normalizedMask.category !== "door";
  let roomId: string | null = null;
  if (requireSingleRoom) {
    const matchedRooms = new Set<string>();
    for (const [sx, sy] of placed.occupiedSubCells) {
      const cx = (sx + 0.5) * subStep;
      const cy = (sy + 0.5) * subStep;
      const room = context.rooms.find(
        (r) =>
          cx >= r.rect[0] - EPS &&
          cx <= r.rect[2] + EPS &&
          cy >= r.rect[1] - EPS &&
          cy <= r.rect[3] + EPS,
      );
      if (!room) {
        return {
          ok: false,
          code: "outside_room",
          reason: `Footprint must lie inside a declared room on deck ${context.deckIndex}`,
          placed,
          collidingIds: [],
        };
      }
      matchedRooms.add(room.id);
    }
    if (matchedRooms.size > 1) {
      return {
        ok: false,
        code: "straddles_rooms",
        reason: `Footprint straddles multiple rooms (${[...matchedRooms].sort().join(", ")})`,
        placed,
        collidingIds: [],
      };
    }
    roomId = [...matchedRooms][0] ?? null;

    const wallGapM = candidate.wallGapM ?? 0;
    if (wallGapM > 0 && roomId) {
      const hostRoom = context.rooms.find((r) => r.id === roomId)!;
      const g = wallGapM - EPS;
      for (const rect of placed.occupiedRectsM) {
        if (
          rect[0] < hostRoom.rect[0] + g ||
          rect[1] < hostRoom.rect[1] + g ||
          rect[2] > hostRoom.rect[2] - g ||
          rect[3] > hostRoom.rect[3] - g
        ) {
          return {
            ok: false,
            code: "wall_clearance",
            reason: `Footprint must keep ${wallGapM} m clearance from walls of room ${hostRoom.id}`,
            placed,
            roomId,
            collidingIds: [],
          };
        }
      }
    }
  }

  // 3b. Interior partitions & non-walkable walls (flush contact legal; interior intersection rejected except doors).
  if (
    normalizedMask.category !== "door" &&
    context.blockingSegments &&
    context.blockingSegments.length > 0
  ) {
    for (const seg of context.blockingSegments) {
      for (const rect of placed.occupiedRectsM) {
        if (segmentIntersectsRectInterior(seg.a, seg.b, rect)) {
          return {
            ok: false,
            code: "wall_clearance",
            reason: `Footprint intersects an interior partition on deck ${context.deckIndex}`,
            placed,
            roomId,
            collidingIds: [],
          };
        }
      }
    }
  }

  // 4. Approach zones (doors, pilot seat, interior wall buttons).
  const blockedZones: string[] = [];
  for (const zone of context.approachZones) {
    if (rectsAnyOverlap(placed.occupiedRectsM, [zone.rect])) {
      blockedZones.push(zone.id);
    }
  }
  if (blockedZones.length > 0) {
    return {
      ok: false,
      code: "blocks_approach",
      reason: `Footprint blocks approach clearance (${blockedZones.join(", ")})`,
      placed,
      roomId,
      collidingIds: blockedZones,
    };
  }

  // 5. Exact mask-to-mask overlap against existing deck placements.
  const checkClearance = candidate.checkClearance ?? true;
  const occupiedCollisions: string[] = [];
  const clearanceCollisions: string[] = [];
  for (const other of context.existing) {
    if (candidate.id !== undefined && other.id === candidate.id) continue;
    if (other.placed) {
      const report = scuPlacementsOverlap(placed, other.placed, {
        includeClearance: checkClearance,
      });
      if (report.occupiedOverlap) {
        occupiedCollisions.push(other.id);
      } else if (checkClearance && report.clearanceConflict) {
        clearanceCollisions.push(other.id);
      }
      continue;
    }
    const otherRects = other.rectsM ?? [];
    const otherPolys = other.polygonsM ?? [];
    if (
      (otherRects.length > 0 &&
        rectsAnyOverlap(placed.occupiedRectsM, otherRects)) ||
      (otherPolys.length > 0 &&
        rectsOverlapPolygons(placed.occupiedRectsM, otherPolys))
    ) {
      occupiedCollisions.push(other.id);
      continue;
    }
    if (checkClearance) {
      const otherClearance = other.clearanceRectsM ?? [];
      if (
        (otherClearance.length > 0 &&
          rectsAnyOverlap(placed.occupiedRectsM, otherClearance)) ||
        (placed.clearanceRectsM.length > 0 &&
          ((otherRects.length > 0 &&
            rectsAnyOverlap(placed.clearanceRectsM, otherRects)) ||
            (otherPolys.length > 0 &&
              rectsOverlapPolygons(placed.clearanceRectsM, otherPolys))))
      ) {
        clearanceCollisions.push(other.id);
      }
    }
  }
  if (occupiedCollisions.length > 0) {
    return {
      ok: false,
      code: "overlap",
      reason: `Footprint overlaps ${occupiedCollisions.join(", ")}`,
      placed,
      roomId,
      collidingIds: occupiedCollisions,
    };
  }
  if (clearanceCollisions.length > 0) {
    return {
      ok: false,
      code: "clearance_conflict",
      reason: `Footprint violates clearance zone of ${clearanceCollisions.join(", ")}`,
      placed,
      roomId,
      collidingIds: clearanceCollisions,
    };
  }

  // 6. Optional live ship-local `DeckCollisionFrame` obstacle check.
  if (context.collisionFrame && context.origin) {
    const blockedObstacles: string[] = [];
    for (const rect of placed.occupiedRectsM) {
      const shipPoly = rectToShipPoly(context.origin, rect);
      for (const obstacle of context.collisionFrame.obstacles) {
        if (
          candidate.id !== undefined &&
          (obstacle.id === candidate.id ||
            obstacle.id === `scu:${candidate.id}` ||
            obstacle.id.startsWith(`scu:${candidate.id}:`))
        ) {
          continue;
        }
        if (positiveOverlap(shipPoly, obstacle.vertices)) {
          if (!blockedObstacles.includes(obstacle.id)) {
            blockedObstacles.push(obstacle.id);
          }
        }
      }
    }
    if (blockedObstacles.length > 0) {
      return {
        ok: false,
        code: "collision_frame_blocked",
        reason: `Footprint collides with deck obstacles (${blockedObstacles.join(", ")})`,
        placed,
        roomId,
        collidingIds: blockedObstacles,
      };
    }
  }

  return {
    ok: true,
    placed,
    roomId,
    collidingIds: [],
  };
}

// ------------------------------------------------------------------ prefab integration

/**
 * Build a full `ScuDeckPlacementContext` from a `ShipPrefabDocumentV1`, component catalog,
 * and optional draft furnishings for any declared deck.
 */
export function buildPrefabScuDeckContext(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  options: PrefabScuContextOptions = {},
): ScuDeckPlacementContext {
  const deckIndex = options.deckIndex ?? 0;
  const dv = deckVolume(doc, deckIndex);
  const interior = deriveInterior(doc, deckIndex, catalog);
  const walkableCells = new Set(
    interior.floors
      .filter((f) => !f.partial)
      .map((f) => `${f.cell[0]},${f.cell[1]}`),
  );
  const approachZones: ScuApproachZone[] = deckApproachZones(
    interior.doors,
    interior.station?.at ?? null,
    (x, y) => walkableCells.has(`${Math.floor(x)},${Math.floor(y)}`),
  ).map((z) => ({ id: z.id, rect: z.rect }));

  if (deckIndex === 0 && doc.logic?.devices.length) {
    for (const device of doc.logic.devices) {
      if (device.kind !== "button") continue;
      const place = logicWallPlacement(doc, device, catalog);
      if (!("error" in place) && place.side === "interior") {
        approachZones.push({
          id: `button:${device.id}`,
          rect: buttonApproachRect(place),
        });
      }
    }
  }

  const ignore = new Set(options.ignoreIds ?? []);
  const existing: ScuExistingPlacement[] = [];

  // Derived room sockets (including control seats & deck-0 fixtures) matching validateShipDraftFurnishings.
  const socketCounts = new Map<string, number>();
  const seenFixtures = new Set<string>();
  for (const s of interior.sockets) {
    const n = socketCounts.get(s.room) ?? 0;
    socketCounts.set(s.room, n + 1);
    if (s.fixture) seenFixtures.add(s.fixture);
    const id = s.fixture ? `fixture:${s.fixture}` : `socket:${s.room}:${n}`;
    if (ignore.has(id) || (s.fixture && ignore.has(s.fixture))) continue;
    existing.push({
      id,
      category: "furniture",
      rectsM: [[s.at[0], s.at[1], s.at[0] + s.size[0], s.at[1] + s.size[1]]],
    });
  }

  if (deckIndex === 0) {
    for (const fx of doc.fixtures ?? []) {
      if (seenFixtures.has(fx.id)) continue;
      const id = `fixture:${fx.id}`;
      if (ignore.has(id) || ignore.has(fx.id)) continue;
      const [w, h] = fixtureSize(fx);
      existing.push({
        id,
        category: "furniture",
        rectsM: [[fx.at[0], fx.at[1], fx.at[0] + w, fx.at[1] + h]],
      });
    }
    for (const m of doc.mounts) {
      if (m.attach !== "interior") continue;
      const id = `mount:${m.id}`;
      if (ignore.has(id) || ignore.has(m.id)) continue;
      const spec = catalog.get(m.component);
      if (!spec) continue;
      const mp = placeMount(m, spec, [], doc);
      if (spec.scuFootprint) {
        const qt = quarterTurnsFromFaceNormal(m.normal ?? "fore");
        existing.push({
          id,
          category: "component",
          placed: placeScuFootprint(spec.scuFootprint, m.at, qt),
        });
      } else {
        existing.push({
          id,
          category: "component",
          rectsM: mountOccupiedRects(mp),
          clearanceRectsM: mountClearanceRects(mp),
        });
      }
    }
    for (const access of fleetAccessPhysicalGeometry(doc)) {
      for (const solid of [...access.frame, ...access.pockets]) {
        if (solid.minZ >= 1.8 + 0.1875 || solid.maxZ <= 0.1875) continue;
        const id = `access:${solid.id}`;
        if (ignore.has(id)) continue;
        existing.push({
          id,
          category: "component",
          polygonsM: [
            solid.polygon.map(([x, y]) => [x, y] as [number, number]),
          ],
        });
      }
    }
  }

  for (const f of options.furnishings ?? []) {
    if (f.deckIndex !== deckIndex) continue;
    if (
      ignore.has(f.placementId) ||
      ignore.has(`furnishing:${f.placementId}`)
    ) {
      continue;
    }
    existing.push({
      id: f.placementId,
      category: "furniture",
      polygonsM: [shipDraftFurnishingPolygonPlan(f)],
    });
  }

  const blockingSegments: ScuBlockingSegment[] = [
    ...interior.partitions.map((p) => ({ a: p.a, b: p.b })),
    ...doc.edges
      .filter((e) => e.deck === deckIndex && !G.edgeTypes[e.type].walkable)
      .map((e) => ({ a: e.a, b: e.b })),
  ];

  for (const extra of options.extraExisting ?? []) {
    if (!ignore.has(extra.id)) existing.push(extra);
  }

  return {
    deckIndex,
    outline: dv?.outline ?? null,
    walkableCells,
    rooms: doc.rooms.filter((r) => r.deck === deckIndex),
    approachZones,
    existing,
    blockingSegments,
    ...(options.collisionFrame
      ? {
          collisionFrame: options.collisionFrame,
          origin: prefabOrigin(doc),
        }
      : {}),
    designCatalog: options.designCatalog ?? DEFAULT_SCU_DESIGN_CATALOG,
    catalog,
  };
}

/**
 * Validate a candidate SCU footprint placement directly against a `ShipPrefabDocumentV1`.
 * Shared by both dashboard preview checks and authoritative draft reducers.
 */
export function validatePrefabScuPlacement(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  candidate: ScuPlacementCandidate,
  options: PrefabScuContextOptions = {},
): ScuPlacementValidationResult {
  const deckIndex = options.deckIndex ?? 0;
  if (!doc.decks.some((d) => d.index === deckIndex)) {
    return {
      ok: false,
      code: "no_deck",
      reason: `Deck ${deckIndex} is not declared`,
      collidingIds: [],
    };
  }
  const ctx = buildPrefabScuDeckContext(doc, catalog, options);
  if (!ctx.outline) {
    return {
      ok: false,
      code: "no_deck",
      reason: `Deck ${deckIndex} has no walkable hull volume`,
      collidingIds: [],
    };
  }
  return validateScuPlacement(candidate, ctx);
}

/**
 * Dashboard cursor snap + live validation helper for modular SCU footprints
 * (components, doors, furniture, cargo — rectangular, L-shaped, H-shaped, or custom).
 */
export function snapPrefabScuPlacement(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  cursorPlanM: readonly [number, number],
  mask: ScuFootprintMask,
  options: PrefabScuContextOptions & {
    readonly id?: string;
    readonly designId?: string;
    readonly quarterTurns?: QuarterTurn;
    readonly yaw?: number;
    readonly snap?: ScuSnapMode;
    readonly requireSingleRoom?: boolean;
    readonly wallGapM?: number;
    readonly checkClearance?: boolean;
    readonly requireClearanceOnFloor?: boolean;
  } = {},
): ScuSnapPlacementResult {
  const rot = resolveScuQuarterTurns({
    yawRad: options.yaw,
    quarterTurns: options.quarterTurns,
  });
  const qt: QuarterTurn = rot.ok
    ? rot.quarterTurns
    : (options.quarterTurns ?? 0);
  const effectiveSnap = options.snap ?? defaultScuSnapMode(mask);
  const originM = snapScuPlacementOrigin(cursorPlanM, mask, qt, effectiveSnap);
  const placed = placeScuFootprint(mask, originM, qt);
  const check = validatePrefabScuPlacement(
    doc,
    catalog,
    {
      id: options.id,
      designId: options.designId,
      mask,
      originM,
      quarterTurns: options.quarterTurns,
      yaw: options.yaw,
      snap: effectiveSnap,
      requireSingleRoom: options.requireSingleRoom,
      wallGapM: options.wallGapM,
      checkClearance: options.checkClearance,
      requireClearanceOnFloor: options.requireClearanceOnFloor,
    },
    options,
  );
  return { originM, quarterTurns: qt, placed, check };
}

/**
 * Dashboard cursor snap + authoritative clearance validation for grid-snapped interior
 * doors (1 m or standard 2 m module) on a ship deck.
 */
export function snapPrefabScuDoor(
  doc: ShipPrefabDocumentV1,
  catalog: PrefabComponentCatalog,
  cursorPlanM: readonly [number, number],
  options: PrefabScuContextOptions & {
    readonly id?: string;
    readonly spanCells?: 1 | 2;
    readonly edgeType?: EdgeTypeId;
  } = {},
): ScuDoorSnapResult {
  const deckIndex = options.deckIndex ?? 0;
  const spanCells = options.spanCells ?? 2;
  const edgeType: EdgeTypeId = options.edgeType ?? "door.standard";
  const [x, y] = cursorPlanM;
  const dH = Math.abs(y - Math.round(y));
  const dV = Math.abs(x - Math.round(x));
  const horizontal = dH <= dV;
  const a: [number, number] = horizontal
    ? [spanCells === 1 ? Math.floor(x) : Math.round(x) - 1, Math.round(y)]
    : [Math.round(x), spanCells === 1 ? Math.floor(y) : Math.round(y) - 1];
  const b: [number, number] = horizontal
    ? [a[0] + spanCells, a[1]]
    : [a[0], a[1] + spanCells];

  const placed = scuFootprintFromPrefabDoor({
    id: options.id ?? "door-candidate",
    a,
    b,
    type: edgeType,
  });

  if (!doc.decks.some((d) => d.index === deckIndex)) {
    return {
      a,
      b,
      horizontal,
      placed,
      check: {
        ok: false,
        code: "no_deck",
        reason: `Deck ${deckIndex} is not declared`,
        placed,
        collidingIds: [],
      },
    };
  }

  const dv = deckVolume(doc, deckIndex);
  if (!dv?.outline) {
    return {
      a,
      b,
      horizontal,
      placed,
      check: {
        ok: false,
        code: "no_deck",
        reason: `Deck ${deckIndex} has no walkable hull volume`,
        placed,
        collidingIds: [],
      },
    };
  }

  if (G.edgeTypes[edgeType].door && spanCells !== 2) {
    return {
      a,
      b,
      horizontal,
      placed,
      check: {
        ok: false,
        code: "door_invalid_edge",
        reason: "Prefab doors span exactly 2 m (2 SCU)",
        placed,
        collidingIds: [],
      },
    };
  }

  const interior = deriveInterior(doc, deckIndex, catalog);
  const segKey = (
    p: readonly [number, number],
    q: readonly [number, number],
  ) =>
    p[0] < q[0] || (p[0] === q[0] && p[1] <= q[1])
      ? `${p[0]},${p[1]}|${q[0]},${q[1]}`
      : `${q[0]},${q[1]}|${p[0]},${p[1]}`;

  const exteriorKeys = new Set(
    interior.exteriorWalls.map((w) => segKey(w.a, w.b)),
  );
  const roomEdgeKeys = new Set<string>();
  for (const room of doc.rooms.filter((r) => r.deck === deckIndex)) {
    for (const [cx, cy] of roomCells(room, dv.outline)) {
      roomEdgeKeys.add(segKey([cx, cy], [cx + 1, cy]));
      roomEdgeKeys.add(segKey([cx, cy + 1], [cx + 1, cy + 1]));
      roomEdgeKeys.add(segKey([cx, cy], [cx, cy + 1]));
      roomEdgeKeys.add(segKey([cx + 1, cy], [cx + 1, cy + 1]));
    }
  }

  const unitKeys: string[] = [];
  for (let i = 0; i < spanCells; i++) {
    const p: [number, number] = horizontal
      ? [a[0] + i, a[1]]
      : [a[0], a[1] + i];
    const q: [number, number] = horizontal
      ? [a[0] + i + 1, a[1]]
      : [a[0], a[1] + i + 1];
    unitKeys.push(segKey(p, q));
  }
  if (unitKeys.every((k) => exteriorKeys.has(k))) {
    return {
      a,
      b,
      horizontal,
      placed,
      check: {
        ok: false,
        code: "door_invalid_edge",
        reason:
          "Exterior openings are edge mounts (airlock or cargo door), not interior door edges",
        placed,
        collidingIds: [],
      },
    };
  }
  if (!unitKeys.every((k) => roomEdgeKeys.has(k) && !exteriorKeys.has(k))) {
    return {
      a,
      b,
      horizontal,
      placed,
      check: {
        ok: false,
        code: "door_invalid_edge",
        reason: "Doors must lie on room boundaries inside the hull",
        placed,
        collidingIds: [],
      },
    };
  }

  const ctx = buildPrefabScuDeckContext(doc, catalog, options);
  const check = validateScuPlacement(
    {
      id: options.id,
      mask: placed.mask,
      originM: placed.originM,
      quarterTurns: 0,
      snap: "quarter",
      requireSingleRoom: false,
      requireClearanceOnFloor: true,
      checkClearance: true,
    },
    ctx,
  );
  return { a, b, horizontal, placed, check };
}

export { FIXTURE_WALL_GAP_M };
