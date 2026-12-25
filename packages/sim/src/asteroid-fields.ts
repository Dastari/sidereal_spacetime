/**
 * Deterministic asteroid field entity rules (#1180, #1045):
 * - Supports ring/arc (optionally anchored to a celestial body), disc, ellipse, belt,
 *   painted brush-stroke blob, plus legacy ellipsoid/box/polygon shapes.
 * - Soft-edge density attenuation, size distributions, approved raw material vein tables,
 *   loot/wreck/scrap find tables, and police/danger level metadata.
 * - Rocks are generated strictly from (field + seed + spatial cell) with bounded per-cell
 *   work, so thousands of rocks require zero database rows.
 */
import {
  DEFAULT_FIELD_RESPAWN_SECONDS,
  FIELD_BRUSH_OPS,
  FIELD_FIND_KINDS,
  FIELD_SHAPES,
  FIELD_SIZE_DISTRIBUTIONS,
  isFieldRawMaterial,
  type FieldFindKind,
  type FieldRockFind,
  type FieldRockSizeBucket,
  type FieldRockVein,
  type FieldSizeDistribution,
  type FieldStatsSummary,
  type ProceduralFieldRock,
} from "@sidereal/content/asteroid-fields";
import { ITEM_LEVELS, ITEM_QUALITIES } from "@sidereal/content/item-rolls";
import {
  systemCenter,
  type AsteroidField,
  type MapBody,
  type MapPoint,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { CARVING, isMassive } from "./rock-carving";
import { SPATIAL_CELL_WIDTH_METERS } from "./spatial-cells";
import { compileZonePath } from "./zone-path";

export const FIELD_LIMITS = {
  cellWidthM: SPATIAL_CELL_WIDTH_METERS,
  maxStrokes: 256,
  maxBeltVertices: 64,
  maxMaterials: 16,
  maxFinds: 16,
  maxRocksPerCell: 16,
  /** Peak expected rocks per square kilometre (100/km^2 = 16 rocks per 400x400 m cell). */
  maxDensityPerKm2: 100,
  minRespawnSeconds: 60,
  maxRespawnSeconds: 30 * 86_400,
  maxRichnessUnits: 10_000,
  /** Separation clearance added between rock radii inside one cell. */
  minClearanceM: 2,
  /** Maximum deterministic sample cells used for live preview estimation. */
  maxEstimateSamples: 256,
} as const;

const CELL_AREA_KM2 = (FIELD_LIMITS.cellWidthM / 1000) ** 2; // 0.16 km^2
const TWO_PI = Math.PI * 2;
const QUALITIES: ReadonlySet<string> = new Set(ITEM_QUALITIES);
const SHAPES: ReadonlySet<string> = new Set(FIELD_SHAPES);
const DISTRIBUTIONS: ReadonlySet<string> = new Set(FIELD_SIZE_DISTRIBUTIONS);
const FIND_KINDS: ReadonlySet<string> = new Set(FIELD_FIND_KINDS);
const BRUSH_OPS: ReadonlySet<string> = new Set(FIELD_BRUSH_OPS);

export interface FieldWorldBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minH: number;
  readonly maxH: number;
}

type BodyLookup =
  | ReadonlyMap<string, Pick<MapBody, "id" | "x" | "y" | "height">>
  | readonly Pick<MapBody, "id" | "x" | "y" | "height">[]
  | undefined;

function findBody(
  bodies: BodyLookup,
  id: string | undefined,
): Pick<MapBody, "id" | "x" | "y" | "height"> | undefined {
  if (!id || !bodies) return undefined;
  if (Array.isArray(bodies)) return bodies.find((b) => b.id === id);
  return (
    bodies as ReadonlyMap<string, Pick<MapBody, "id" | "x" | "y" | "height">>
  ).get(id);
}

/** World-space origin of a field, following `anchorBodyId` when set. */
export function fieldOrigin(
  field: AsteroidField,
  bodies?: BodyLookup,
): MapPoint {
  const anchor = findBody(bodies, field.anchorBodyId);
  if (anchor) {
    return {
      x: anchor.x + field.x,
      y: anchor.y + field.y,
      height: field.height,
    };
  }
  return { x: field.x, y: field.y, height: field.height };
}

function clamp01(value: number): number {
  return !Number.isFinite(value) || value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function softFalloff(
  normalizedDistFromCenter: number,
  edgeFalloff: number,
): number {
  if (normalizedDistFromCenter >= 1) return 0;
  const f = clamp01(edgeFalloff);
  if (f <= 1e-6) return 1;
  const inner = 1 - f;
  if (normalizedDistFromCenter <= inner) return 1;
  return smoothstep01((1 - normalizedDistFromCenter) / f);
}

function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) return Math.hypot(px - ax, py - ay);
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / lenSq);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPolygon(
  x: number,
  y: number,
  verts: readonly { x: number; y: number }[],
): boolean {
  let inside = false;
  for (let i = 0, j = verts.length - 1; i < verts.length; j = i++) {
    const a = verts[i]!;
    const b = verts[j]!;
    if (
      a.y > y !== b.y > y &&
      x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** Tight world-space AABB containing every rock center (plus maxRadius margin). */
export function fieldWorldBounds(
  field: AsteroidField,
  bodies?: BodyLookup,
): FieldWorldBounds {
  const origin = fieldOrigin(field, bodies);
  const pad = Math.max(0, field.maxRadius);
  const halfDepth = field.depth / 2;
  let minX = origin.x;
  let maxX = origin.x;
  let minY = origin.y;
  let maxY = origin.y;

  switch (field.shape) {
    case "disc": {
      const r = field.outerRadius ?? Math.max(field.width, field.length) / 2;
      minX = origin.x - r;
      maxX = origin.x + r;
      minY = origin.y - r;
      maxY = origin.y + r;
      break;
    }
    case "ring": {
      const r = field.outerRadius ?? Math.max(field.width, field.length) / 2;
      minX = origin.x - r;
      maxX = origin.x + r;
      minY = origin.y - r;
      maxY = origin.y + r;
      break;
    }
    case "ellipse": {
      const a = field.width / 2;
      const b = field.length / 2;
      const rot = field.rotationRad ?? 0;
      const c = Math.cos(rot);
      const s = Math.sin(rot);
      const ex = Math.hypot(a * c, b * s);
      const ey = Math.hypot(a * s, b * c);
      minX = origin.x - ex;
      maxX = origin.x + ex;
      minY = origin.y - ey;
      maxY = origin.y + ey;
      break;
    }
    case "belt": {
      const halfW = (field.beltWidth ?? Math.max(field.width, 100)) / 2;
      const pts = field.vertices;
      if (pts.length) {
        minX = Infinity;
        maxX = -Infinity;
        minY = Infinity;
        maxY = -Infinity;
        for (const p of pts) {
          const wx = origin.x + p.x;
          const wy = origin.y + p.y;
          if (wx - halfW < minX) minX = wx - halfW;
          if (wx + halfW > maxX) maxX = wx + halfW;
          if (wy - halfW < minY) minY = wy - halfW;
          if (wy + halfW > maxY) maxY = wy + halfW;
        }
      }
      break;
    }
    case "blob": {
      const strokes = field.strokes ?? [];
      const addStrokes = strokes.filter((s) => s.op === "add");
      if (addStrokes.length) {
        minX = Infinity;
        maxX = -Infinity;
        minY = Infinity;
        maxY = -Infinity;
        for (const st of addStrokes) {
          const wx = origin.x + st.x;
          const wy = origin.y + st.y;
          if (wx - st.radius < minX) minX = wx - st.radius;
          if (wx + st.radius > maxX) maxX = wx + st.radius;
          if (wy - st.radius < minY) minY = wy - st.radius;
          if (wy + st.radius > maxY) maxY = wy + st.radius;
        }
      }
      break;
    }
    case "polygon": {
      const verts = field.vertices.some((v) => v.in || v.out)
        ? compileZonePath(field.vertices)
        : field.vertices;
      if (verts.length) {
        minX = Infinity;
        maxX = -Infinity;
        minY = Infinity;
        maxY = -Infinity;
        for (const p of verts) {
          const wx = origin.x + p.x;
          const wy = origin.y + p.y;
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
        }
      }
      break;
    }
    default: {
      minX = origin.x - field.width / 2;
      maxX = origin.x + field.width / 2;
      minY = origin.y - field.length / 2;
      maxY = origin.y + field.length / 2;
      break;
    }
  }

  return {
    minX: minX - pad,
    maxX: maxX + pad,
    minY: minY - pad,
    maxY: maxY + pad,
    minH: origin.height - halfDepth - pad,
    maxH: origin.height + halfDepth + pad,
  };
}

type Loop = [x: number, y: number][];
/** A field as a chart shows it: its name and border, never what is in it. World metres, whole. The
 * loops are one shape by the nonzero rule: those that overlap are one, a turned one is a hole. */
export interface ChartedField {
  id: string;
  name: string;
  /** In the middle of the rocks. */
  at: [x: number, y: number];
  loops: Loop[];
  /** What its rocks hold, where that is set. */
  ores?: readonly string[];
}
export function chartField(
  field: AsteroidField,
  bodies?: BodyLookup,
): ChartedField {
  const o = fieldOrigin(field, bodies);
  const r = field.outerRadius ?? Math.max(field.width, field.length) / 2;
  let middle = { x: 0, y: 0 };
  /** Around one point, against the clock, or the part `from` to `from + sweep`. */
  const around = (
    a: number,
    b = a,
    { x = 0, y = 0, turn = 0, from = 0, sweep = TWO_PI, steps = 48 } = {},
  ): Loop =>
    Array.from({ length: sweep < TWO_PI ? steps + 1 : steps }, (_, i) => {
      const angle = from + (sweep * i) / steps,
        [px, py] = [Math.cos(angle) * a, Math.sin(angle) * b];
      return [
        x + px * Math.cos(turn) - py * Math.sin(turn),
        y + px * Math.sin(turn) + py * Math.cos(turn),
      ];
    });
  const loops = ((): Loop[] => {
    switch (field.shape) {
      case "disc":
        return [around(r)];
      case "ring": {
        const inner = field.innerRadius ?? 0,
          sweep = Math.min(TWO_PI, field.arcSweepRad ?? TWO_PI),
          from = field.arcStartRad ?? 0,
          part = sweep < TWO_PI - 1e-6,
          half = part ? from + sweep / 2 : Math.PI / 2;
        middle = {
          x: (Math.cos(half) * (inner + r)) / 2,
          y: (Math.sin(half) * (inner + r)) / 2,
        };
        if (!part)
          return inner > 0 ? [around(r), around(inner).reverse()] : [around(r)];
        const steps = 24,
          arc = around(r, r, { from, sweep, steps });
        return [
          inner > 0
            ? [
                ...arc,
                ...around(inner, inner, { from, sweep, steps }).reverse(),
              ]
            : [...arc, [0, 0]],
        ];
      }
      case "ellipse":
        return [
          around(field.width / 2, field.length / 2, {
            turn: field.rotationRad ?? 0,
          }),
        ];
      case "ellipsoid":
        return [around(field.width / 2, field.length / 2)];
      case "box": {
        const [x, y] = [field.width / 2, field.length / 2];
        return [
          [
            [x, y],
            [-x, y],
            [-x, -y],
            [x, -y],
          ],
        ];
      }
      case "polygon":
        return [
          (field.vertices.some((v) => v.in || v.out)
            ? compileZonePath(field.vertices)
            : field.vertices
          ).map(({ x, y }) => [x, y]),
        ];
      case "belt": {
        const half = (field.beltWidth ?? Math.max(field.width, 100)) / 2,
          points = field.vertices;
        middle = points[Math.floor(points.length / 2)] ?? middle;
        return points.slice(1).map((to, i) => {
          const from = points[i]!,
            along = Math.atan2(to.y - from.y, to.x - from.x),
            end = { sweep: Math.PI, steps: 12 };
          return [
            ...around(half, half, {
              ...{ ...end, x: to.x, y: to.y },
              from: along - Math.PI / 2,
            }),
            ...around(half, half, {
              ...{ ...end, x: from.x, y: from.y },
              from: along + Math.PI / 2,
            }),
          ];
        });
      }
      case "blob": {
        const drawn = (field.strokes ?? []).filter(({ op }) => op === "add");
        middle = drawn[Math.floor(drawn.length / 2)] ?? middle;
        const steps = drawn.length > 24 ? 12 : 24;
        return drawn.map(({ x, y, radius }) =>
          around(radius, radius, { x, y, steps }),
        );
      }
    }
  })();
  return {
    ...(field.materials?.length && {
      ores: field.materials.map(({ materialId }) => materialId),
    }),
    ...{ id: field.id, name: field.name },
    at: [Math.round(o.x + middle.x), Math.round(o.y + middle.y)],
    loops: loops.map((loop) =>
      loop.map(([x, y]) => [Math.round(o.x + x), Math.round(o.y + y)]),
    ),
  };
}

/** Normalized angle delta from `start` moving counter-clockwise in [0, 2*PI). */
function wrapAngle(rad: number): number {
  const m = rad % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

/**
 * Evaluate soft-edged relative density weight in [0, 2] (normally [0, 1], up to 2
 * where a density brush boosts a painted blob) at world coordinate (x, y, height).
 */
export function fieldDensityAt(
  field: AsteroidField,
  bodies: BodyLookup,
  x: number,
  y: number,
  height = field.height,
): number {
  const origin = fieldOrigin(field, bodies);
  const lx = x - origin.x;
  const ly = y - origin.y;
  const lh = height - origin.height;
  const halfDepth = field.depth / 2;
  if (halfDepth > 0 && Math.abs(lh) > halfDepth) return 0;

  const falloff = field.edgeFalloff ?? 0.25;
  const zWeight =
    halfDepth > 0 ? softFalloff(Math.abs(lh) / halfDepth, falloff) : 1;
  if (zWeight <= 0) return 0;

  switch (field.shape) {
    case "disc": {
      const r = field.outerRadius ?? Math.max(field.width, field.length) / 2;
      if (r <= 0) return 0;
      return softFalloff(Math.hypot(lx, ly) / r, falloff) * zWeight;
    }
    case "ring": {
      const inner = field.innerRadius ?? 0;
      const outer =
        field.outerRadius ?? Math.max(field.width, field.length) / 2;
      const span = outer - inner;
      if (span <= 0) return 0;
      const d = Math.hypot(lx, ly);
      if (d < inner || d > outer) return 0;
      // Normalized distance from radial centreline of the ring band [0 at mid, 1 at edge].
      const mid = (inner + outer) / 2;
      const radialNorm = Math.abs(d - mid) / (span / 2);
      let weight = softFalloff(radialNorm, falloff);
      const sweep = field.arcSweepRad ?? TWO_PI;
      if (sweep < TWO_PI - 1e-6) {
        const start = field.arcStartRad ?? 0;
        const delta = wrapAngle(Math.atan2(ly, lx) - start);
        if (delta > sweep) return 0;
        const edgeAngle = Math.min(delta, sweep - delta);
        const halfSweep = sweep / 2;
        const arcNorm = 1 - edgeAngle / halfSweep;
        weight *= softFalloff(arcNorm, falloff);
      }
      return weight * zWeight;
    }
    case "ellipse": {
      const a = field.width / 2;
      const b = field.length / 2;
      if (a <= 0 || b <= 0) return 0;
      const rot = field.rotationRad ?? 0;
      const c = Math.cos(-rot);
      const s = Math.sin(-rot);
      const rx = lx * c - ly * s;
      const ry = lx * s + ly * c;
      return softFalloff(Math.hypot(rx / a, ry / b), falloff) * zWeight;
    }
    case "belt": {
      const verts = field.vertices;
      const halfW = (field.beltWidth ?? Math.max(field.width, 100)) / 2;
      if (verts.length < 2 || halfW <= 0) return 0;
      let minDist = Infinity;
      for (let i = 0; i < verts.length - 1; i++) {
        const a = verts[i]!;
        const b = verts[i + 1]!;
        const d = segmentDistance(lx, ly, a.x, a.y, b.x, b.y);
        if (d < minDist) minDist = d;
      }
      return softFalloff(minDist / halfW, falloff) * zWeight;
    }
    case "blob": {
      const strokes = field.strokes ?? [];
      if (!strokes.length) return 0;
      let coverage = 0;
      let densityMod = 1;
      for (const st of strokes) {
        if (st.radius <= 0) continue;
        const d = Math.hypot(lx - st.x, ly - st.y) / st.radius;
        if (d >= 1) continue;
        const influence = softFalloff(d, Math.max(0.2, falloff));
        if (st.op === "add") {
          const add = clamp01(st.weight) * influence;
          coverage = Math.min(1, coverage + add * (1 - coverage * 0.5));
        } else if (st.op === "erase") {
          coverage *= 1 - clamp01(st.weight) * influence;
        } else if (st.op === "density") {
          const target = Number.isFinite(st.weight) ? st.weight : 1;
          densityMod = densityMod + (target - densityMod) * influence;
        }
      }
      if (coverage <= 1e-4) return 0;
      return (
        Math.min(2, coverage * Math.max(0.1, Math.min(2, densityMod))) * zWeight
      );
    }
    case "ellipsoid": {
      const norm = Math.hypot(
        (2 * lx) / field.width,
        (2 * ly) / field.length,
        halfDepth > 0 ? lh / halfDepth : 0,
      );
      return softFalloff(norm, falloff);
    }
    case "box": {
      const nx = Math.abs(lx) / (field.width / 2);
      const ny = Math.abs(ly) / (field.length / 2);
      return softFalloff(Math.max(nx, ny), falloff) * zWeight;
    }
    case "polygon": {
      const verts = field.vertices.some((v) => v.in || v.out)
        ? compileZonePath(field.vertices)
        : field.vertices;
      if (verts.length < 3 || !pointInPolygon(lx, ly, verts)) return 0;
      if (falloff <= 1e-6) return zWeight;
      let edgeDist = Infinity;
      for (let i = 0; i < verts.length; i++) {
        const a = verts[i]!;
        const b = verts[(i + 1) % verts.length]!;
        const d = segmentDistance(lx, ly, a.x, a.y, b.x, b.y);
        if (d < edgeDist) edgeDist = d;
      }
      const refEdge = Math.max(
        10,
        Math.min(field.width, field.length) * 0.5 * falloff,
      );
      return smoothstep01(edgeDist / refEdge) * zWeight;
    }
  }
}

/** Deterministic 32-bit FNV-1a + Murmur finalizer hash for cell coordinates. */
function hashCell(
  seed: number,
  fieldId: string,
  cellX: number,
  cellY: number,
  salt = 0,
): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < fieldId.length; i++) {
    h ^= fieldId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const mix = (v: number) => {
    h ^= v >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(cellX | 0);
  mix(Math.floor(cellX / 4294967296) | 0);
  mix(cellY | 0);
  mix(Math.floor(cellY / 4294967296) | 0);
  mix(salt | 0);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleRockRadius(
  minRadius: number,
  maxRadius: number,
  distribution: FieldSizeDistribution,
  rng: () => number,
): number {
  if (maxRadius <= minRadius) return minRadius;
  let t: number;
  switch (distribution) {
    case "uniform":
      t = rng();
      break;
    case "small-heavy": {
      const u = rng();
      t = u * u;
      break;
    }
    case "large-heavy": {
      const u = rng();
      t = 1 - (1 - u) * (1 - u);
      break;
    }
    case "bell":
      t = (rng() + rng() + rng()) / 3;
      break;
  }
  return minRadius + t * (maxRadius - minRadius);
}

export function rockSizeBucket(
  radius: number,
  minRadius: number,
  maxRadius: number,
): FieldRockSizeBucket {
  if (maxRadius <= minRadius + 1e-6) return "medium";
  const t = clamp01((radius - minRadius) / (maxRadius - minRadius));
  if (t < 0.4) return "small";
  if (t < 0.78) return "medium";
  return "large";
}

function rollVeins(
  field: AsteroidField,
  bucket: FieldRockSizeBucket,
  rng: () => number,
): FieldRockVein[] {
  const materials = field.materials;
  if (!materials?.length) return [];
  const veins: FieldRockVein[] = [];
  const sorted = [...materials].sort((a, b) =>
    a.materialId.localeCompare(b.materialId),
  );
  for (const entry of sorted) {
    if (entry.chancePct <= 0) continue;
    if (rng() * 100 >= entry.chancePct) continue;
    const base = entry.richness[bucket];
    if (base <= 0) continue;
    // Slight deterministic richness jitter (+/- 15%) rounded to whole units (min 1).
    const units = Math.max(1, Math.round(base * (0.85 + rng() * 0.3)));
    veins.push({
      index: veins.length,
      materialId: entry.materialId,
      totalUnits: units,
    });
  }
  return veins;
}

function rollFind(
  field: AsteroidField,
  rng: () => number,
): FieldRockFind | undefined {
  const finds = field.finds;
  if (!finds?.length) return undefined;
  const sorted = [...finds].sort(
    (a, b) => a.kind.localeCompare(b.kind) || a.rarity.localeCompare(b.rarity),
  );
  for (const entry of sorted) {
    if (entry.chancePct <= 0) continue;
    if (rng() * 100 < entry.chancePct) {
      const minL = entry.minLevel ?? 1;
      const maxL = Math.max(minL, entry.maxLevel ?? minL);
      const level = minL + Math.floor(rng() * (maxL - minL + 1));
      return { kind: entry.kind, rarity: entry.rarity, level };
    }
  }
  return undefined;
}

/**
 * Deterministically generate all rocks of `field` inside spatial cell `(cellX, cellY)`.
 * Fast O(1) AABB reject when the cell does not intersect the field.
 */
export function fieldRocksInCell(
  field: AsteroidField,
  bodies: BodyLookup,
  cellX: number,
  cellY: number,
  options?: { readonly systemId?: string; readonly bounds?: FieldWorldBounds },
): ProceduralFieldRock[] {
  if (field.density <= 0) return [];
  const W = FIELD_LIMITS.cellWidthM;
  const cellMinX = cellX * W;
  const cellMaxX = cellMinX + W;
  const cellMinY = cellY * W;
  const cellMaxY = cellMinY + W;
  const bounds = options?.bounds ?? fieldWorldBounds(field, bodies);
  if (
    cellMaxX < bounds.minX ||
    cellMinX > bounds.maxX ||
    cellMaxY < bounds.minY ||
    cellMinY > bounds.maxY
  ) {
    return [];
  }

  const origin = fieldOrigin(field, bodies);
  const peakPerCell = Math.min(
    FIELD_LIMITS.maxRocksPerCell,
    Math.max(0, field.density) * CELL_AREA_KM2,
  );
  if (peakPerCell <= 1e-6) return [];

  // Use a 4x4 stratified sub-grid (16 candidate slots) so rocks spread naturally
  // while keeping per-cell work strictly bounded (at most 16 evaluations).
  const slots = FIELD_LIMITS.maxRocksPerCell;
  const grid = 4;
  const subW = W / grid;
  const acceptScale = peakPerCell / slots;
  const distribution: FieldSizeDistribution =
    field.sizeDistribution ?? "small-heavy";
  const prefix = options?.systemId ? `${options.systemId}:` : "";
  const rocks: ProceduralFieldRock[] = [];

  for (let slot = 0; slot < slots; slot++) {
    const rng = makeRng(hashCell(field.seed, field.id, cellX, cellY, slot + 1));
    const gx = slot % grid;
    const gy = Math.floor(slot / grid);
    let x = cellMinX + (gx + 0.12 + rng() * 0.76) * subW;
    let y = cellMinY + (gy + 0.12 + rng() * 0.76) * subW;
    let height =
      field.depth > 0
        ? origin.height + (rng() - 0.5) * field.depth
        : origin.height;
    const weight = fieldDensityAt(field, bodies, x, y, height);
    if (!(weight > 0)) continue;
    const prob = Math.min(1, acceptScale * weight);
    if (!(prob > 0) || rng() >= prob) continue;

    const radius = Math.min(
      CARVING.maxRadiusM,
      sampleRockRadius(field.minRadius, field.maxRadius, distribution, rng),
    );
    if (isMassive(radius)) {
      // Lies in the plane of the ships, which carve it, and so far inside its cell that no rock of the
      // next one can be in it.
      const room = Math.min(W / 2, radius + CARVING.minRadiusM);
      x = Math.max(cellMinX + room, Math.min(cellMaxX - room, x));
      y = Math.max(cellMinY + room, Math.min(cellMaxY - room, y));
      height = 0;
    }
    // Keep rocks separated so they never overlap inside the cell.
    let overlaps = false;
    for (const prev of rocks) {
      const minSep = prev.radius + radius + FIELD_LIMITS.minClearanceM;
      const dx = prev.x - x;
      const dy = prev.y - y;
      if (dx * dx + dy * dy < minSep * minSep) {
        overlaps = true;
        break;
      }
    }
    if (overlaps) continue;

    const seed = Math.floor(rng() * 4294967296) >>> 0;
    const bucket = rockSizeBucket(radius, field.minRadius, field.maxRadius);
    const veins = rollVeins(field, bucket, rng);
    const find = rollFind(field, rng);

    rocks.push({
      id: `${prefix}${field.id}:${cellX}:${cellY}:${slot}`,
      fieldId: field.id,
      cellX,
      cellY,
      slot,
      x,
      y,
      height,
      radius,
      seed,
      sizeBucket: bucket,
      veins,
      ...(find ? { find } : {}),
    });
  }

  return rocks;
}

/**
 * Deterministic relocation for a depleted rock after its ~3-day respawn window:
 * places the returned rock at a new valid spot inside the field with fresh veins. A massive rock is a
 * place of its own and comes back where it was.
 */
export function relocatedFieldRock(
  field: AsteroidField,
  bodies: BodyLookup,
  rock: ProceduralFieldRock,
  respawnCount: number,
): ProceduralFieldRock {
  if (respawnCount <= 0) return rock;
  const bounds = fieldWorldBounds(field, bodies);
  const origin = fieldOrigin(field, bodies);
  const rng = makeRng(
    hashCell(
      field.seed,
      rock.id,
      rock.cellX,
      rock.cellY,
      respawnCount * 7919 + 17,
    ),
  );
  if (isMassive(rock.radius)) {
    const seed = Math.floor(rng() * 4294967296) >>> 0;
    return {
      ...rock,
      seed,
      veins: rollVeins(field, rock.sizeBucket, rng),
      find: rollFind(field, rng),
    };
  }
  const spanX = Math.max(1, bounds.maxX - bounds.minX);
  const spanY = Math.max(1, bounds.maxY - bounds.minY);
  const distribution: FieldSizeDistribution =
    field.sizeDistribution ?? "small-heavy";

  for (let attempt = 0; attempt < 32; attempt++) {
    const x = bounds.minX + rng() * spanX;
    const y = bounds.minY + rng() * spanY;
    const height =
      field.depth > 0
        ? origin.height + (rng() - 0.5) * field.depth
        : origin.height;
    const weight = fieldDensityAt(field, bodies, x, y, height);
    if (weight <= 0.05) continue;
    const radius = sampleRockRadius(
      field.minRadius,
      field.maxRadius,
      distribution,
      rng,
    );
    if (isMassive(radius)) continue;
    const seed = Math.floor(rng() * 4294967296) >>> 0;
    const bucket = rockSizeBucket(radius, field.minRadius, field.maxRadius);
    const veins = rollVeins(field, bucket, rng);
    const find = rollFind(field, rng);
    return {
      ...rock,
      // Its id names the cell that it was made in; it is looked for where it is now.
      cellX: Math.floor(x / FIELD_LIMITS.cellWidthM),
      cellY: Math.floor(y / FIELD_LIMITS.cellWidthM),
      x,
      y,
      height,
      radius,
      seed,
      sizeBucket: bucket,
      veins,
      ...(find ? { find } : { find: undefined }),
    };
  }
  return rock;
}

/**
 * Bounded preview summary for Developer Mode (PR 3) and validation checks:
 * estimates total rocks, expected material units per respawn cycle, and expected finds
 * in strictly O(maxEstimateSamples) work regardless of field size.
 */
export function estimateFieldStats(
  field: AsteroidField,
  bodies?: BodyLookup,
): FieldStatsSummary {
  const respawnSeconds = field.respawnSeconds ?? DEFAULT_FIELD_RESPAWN_SECONDS;
  const expectedFindsPerCycle: Record<FieldFindKind, number> = {
    "loot-crate": 0,
    wreck: 0,
    scrap: 0,
  };
  const expectedUnitsPerCycle: Record<string, number> = {};
  if (field.density <= 0) {
    return {
      estimatedRocks: 0,
      areaKm2: 0,
      expectedUnitsPerCycle,
      expectedFindsPerCycle,
      respawnSeconds,
    };
  }

  const bounds = fieldWorldBounds(field, bodies);
  const W = FIELD_LIMITS.cellWidthM;
  const minCX = Math.floor(bounds.minX / W);
  const maxCX = Math.floor(bounds.maxX / W);
  const minCY = Math.floor(bounds.minY / W);
  const maxCY = Math.floor(bounds.maxY / W);
  const nx = Math.max(1, maxCX - minCX + 1);
  const ny = Math.max(1, maxCY - minCY + 1);
  const totalCells = nx * ny;

  const stride = Math.max(
    1,
    Math.ceil(Math.sqrt(totalCells / FIELD_LIMITS.maxEstimateSamples)),
  );
  let sampledCells = 0;
  let insideSamples = 0;
  let rocksFound = 0;

  for (let cy = minCY; cy <= maxCY; cy += stride) {
    for (let cx = minCX; cx <= maxCX; cx += stride) {
      sampledCells++;
      const cellRocks = fieldRocksInCell(field, bodies, cx, cy, { bounds });
      if (cellRocks.length > 0) insideSamples++;
      rocksFound += cellRocks.length;
      for (const rock of cellRocks) {
        for (const vein of rock.veins) {
          expectedUnitsPerCycle[vein.materialId] =
            (expectedUnitsPerCycle[vein.materialId] ?? 0) + vein.totalUnits;
        }
        if (rock.find) {
          expectedFindsPerCycle[rock.find.kind] += 1;
        }
      }
    }
  }

  const scale = sampledCells > 0 ? totalCells / sampledCells : 0;
  for (const key of Object.keys(expectedUnitsPerCycle)) {
    expectedUnitsPerCycle[key] = Math.round(
      expectedUnitsPerCycle[key]! * scale,
    );
  }
  for (const kind of FIELD_FIND_KINDS) {
    expectedFindsPerCycle[kind] = Math.round(
      expectedFindsPerCycle[kind] * scale,
    );
  }

  return {
    estimatedRocks: Math.round(rocksFound * scale),
    areaKm2: Number((insideSamples * scale * CELL_AREA_KM2).toFixed(2)),
    expectedUnitsPerCycle,
    expectedFindsPerCycle,
    respawnSeconds,
  };
}

export interface FieldPreviewRock {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly primaryMaterialId?: string;
  readonly hasFind: boolean;
}

/**
 * Deterministic bounded sample of rocks across a procedural field for live map preview.
 * Bounded by `FIELD_LIMITS.maxEstimateSamples` cells and `maxDots` output points so
 * drawing stays well under 1 ms per frame even for huge system-wide rings.
 */
export function sampleFieldPreviewRocks(
  field: AsteroidField,
  bodies?: BodyLookup,
  maxDots = 320,
): FieldPreviewRock[] {
  const cap = Math.max(0, Math.min(1000, Math.floor(maxDots)));
  if (cap === 0 || field.density <= 0) return [];
  const bounds = fieldWorldBounds(field, bodies);
  const w = FIELD_LIMITS.cellWidthM;
  const minCX = Math.floor(bounds.minX / w);
  const maxCX = Math.floor(bounds.maxX / w);
  const minCY = Math.floor(bounds.minY / w);
  const maxCY = Math.floor(bounds.maxY / w);
  const nx = Math.max(1, maxCX - minCX + 1);
  const ny = Math.max(1, maxCY - minCY + 1);
  const totalCells = nx * ny;
  const stride = Math.max(
    1,
    Math.ceil(Math.sqrt(totalCells / FIELD_LIMITS.maxEstimateSamples)),
  );
  const collected: FieldPreviewRock[] = [];
  for (let cy = minCY; cy <= maxCY; cy += stride) {
    for (let cx = minCX; cx <= maxCX; cx += stride) {
      const cellRocks = fieldRocksInCell(field, bodies, cx, cy, { bounds });
      for (const rock of cellRocks) {
        collected.push({
          x: rock.x,
          y: rock.y,
          radius: rock.radius,
          primaryMaterialId: rock.veins[0]?.materialId,
          hasFind: Boolean(rock.find),
        });
      }
    }
  }
  if (collected.length <= cap) return collected;
  // Deterministic even decimation preserving finds first.
  const out: FieldPreviewRock[] = [];
  const step = collected.length / cap;
  for (let i = 0; i < cap; i++) {
    out.push(collected[Math.min(collected.length - 1, Math.floor(i * step))]!);
  }
  return out;
}

/** Return the exact server validation error for a procedural field, or undefined if valid. */
export function fieldValidationError(
  field: AsteroidField,
  doc: Pick<
    SystemMapDocument,
    "center" | "primaryStarId" | "bodies" | "radius"
  >,
): string | undefined {
  try {
    const byId = new Map(doc.bodies.map((b) => [b.id, b]));
    validateProceduralField(field, doc, byId);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const finite = (n: number, min: number, max: number, label: string) => {
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
    throw Error(`${label} must be between ${min} and ${max}`);
};

/**
 * Validate a procedural asteroid field entity against system bounds, shape limits,
 * approved raw materials, and find rules.
 */
export function validateProceduralField(
  field: AsteroidField,
  doc: Pick<
    SystemMapDocument,
    "center" | "primaryStarId" | "bodies" | "radius"
  >,
  bodiesById: ReadonlyMap<string, MapBody>,
): void {
  if (!SHAPES.has(field.shape)) throw Error("Unknown field shape");
  finite(
    field.density,
    0,
    FIELD_LIMITS.maxDensityPerKm2,
    "Procedural field density (rocks per km²)",
  );
  if (field.edgeFalloff !== undefined)
    finite(field.edgeFalloff, 0, 1, "Edge falloff");
  if (
    field.sizeDistribution !== undefined &&
    !DISTRIBUTIONS.has(field.sizeDistribution)
  )
    throw Error("Unknown size distribution");
  if (field.dangerLevel !== undefined)
    finite(field.dangerLevel, 0, 100, "Danger level");
  if (field.policeLevel !== undefined)
    finite(field.policeLevel, 0, 100, "Police level");
  if (field.respawnSeconds !== undefined) {
    finite(
      field.respawnSeconds,
      FIELD_LIMITS.minRespawnSeconds,
      FIELD_LIMITS.maxRespawnSeconds,
      "Respawn seconds",
    );
  }
  if (field.anchorBodyId !== undefined && field.anchorBodyId !== "") {
    if (!bodiesById.has(field.anchorBodyId))
      throw Error("Anchor body does not exist in this system");
  }

  switch (field.shape) {
    case "disc": {
      const outer =
        field.outerRadius ?? Math.max(field.width, field.length) / 2;
      finite(outer, 10, 1e8, "Disc outer radius");
      break;
    }
    case "ring": {
      const inner = field.innerRadius ?? 0;
      const outer =
        field.outerRadius ?? Math.max(field.width, field.length) / 2;
      finite(inner, 0, 1e8, "Ring inner radius");
      finite(outer, inner + 10, 1e8, "Ring outer radius");
      if (field.arcStartRad !== undefined)
        finite(field.arcStartRad, -TWO_PI * 2, TWO_PI * 2, "Ring arc start");
      if (field.arcSweepRad !== undefined)
        finite(field.arcSweepRad, 0.05, TWO_PI, "Ring arc sweep");
      break;
    }
    case "ellipse": {
      if (field.rotationRad !== undefined)
        finite(field.rotationRad, -TWO_PI * 2, TWO_PI * 2, "Ellipse rotation");
      break;
    }
    case "belt": {
      if (
        !Array.isArray(field.vertices) ||
        field.vertices.length < 2 ||
        field.vertices.length > FIELD_LIMITS.maxBeltVertices
      )
        throw Error(
          `Belt must have 2 to ${FIELD_LIMITS.maxBeltVertices} path points`,
        );
      for (const p of field.vertices) {
        finite(p.x, -1e8, 1e8, "Belt point X");
        finite(p.y, -1e8, 1e8, "Belt point Y");
      }
      const beltWidth = field.beltWidth ?? field.width;
      finite(beltWidth, 10, 1e7, "Belt width");
      break;
    }
    case "blob": {
      if (
        !Array.isArray(field.strokes) ||
        field.strokes.length < 1 ||
        field.strokes.length > FIELD_LIMITS.maxStrokes
      )
        throw Error(
          `Painted blob must have 1 to ${FIELD_LIMITS.maxStrokes} strokes`,
        );
      if (!field.strokes.some((s) => s.op === "add"))
        throw Error("Painted blob needs at least one add stroke");
      for (const st of field.strokes) {
        if (!BRUSH_OPS.has(st.op)) throw Error("Unknown brush operation");
        finite(st.x, -1e8, 1e8, "Brush X");
        finite(st.y, -1e8, 1e8, "Brush Y");
        finite(st.radius, 5, 1e7, "Brush radius");
        finite(
          st.weight,
          st.op === "density" ? 0.1 : 0,
          st.op === "density" ? 2 : 1,
          "Brush weight",
        );
      }
      break;
    }
    default:
      break;
  }

  // Materials table: strictly approved raw materials from manufacturing.ts.
  if (field.materials !== undefined) {
    if (
      !Array.isArray(field.materials) ||
      field.materials.length > FIELD_LIMITS.maxMaterials
    )
      throw Error("Field materials budget exceeded");
    const seen = new Set<string>();
    for (const entry of field.materials) {
      if (!isFieldRawMaterial(entry.materialId) || seen.has(entry.materialId))
        throw Error(`Unknown or duplicate field material: ${entry.materialId}`);
      seen.add(entry.materialId);
      finite(entry.chancePct, 0, 100, "Material chance");
      if (!entry.richness || typeof entry.richness !== "object")
        throw Error("Material richness is required");
      for (const size of ["small", "medium", "large"] as const)
        finite(
          entry.richness[size],
          0,
          FIELD_LIMITS.maxRichnessUnits,
          `Material ${size} richness`,
        );
    }
  }

  // Finds table: loot crates, wrecks, scrap with existing ItemQuality rarity & levels.
  if (field.finds !== undefined) {
    if (
      !Array.isArray(field.finds) ||
      field.finds.length > FIELD_LIMITS.maxFinds
    )
      throw Error("Field finds budget exceeded");
    const seen = new Set<string>();
    for (const entry of field.finds) {
      if (!FIND_KINDS.has(entry.kind))
        throw Error(`Unknown field find kind: ${entry.kind}`);
      if (!QUALITIES.has(entry.rarity))
        throw Error(`Unknown field find rarity: ${entry.rarity}`);
      const key = `${entry.kind}:${entry.rarity}`;
      if (seen.has(key)) throw Error(`Duplicate field find entry: ${key}`);
      seen.add(key);
      finite(entry.chancePct, 0, 100, "Find chance");
      const minLevel = entry.minLevel ?? 1;
      const maxLevel = entry.maxLevel ?? minLevel;
      finite(minLevel, 1, ITEM_LEVELS.max, "Find min level");
      finite(maxLevel, minLevel, ITEM_LEVELS.max, "Find max level");
      if (!Number.isInteger(minLevel) || !Number.isInteger(maxLevel))
        throw Error("Find levels must be integers");
    }
  }

  // Bounds must remain inside the system sphere.
  const center = systemCenter(doc);
  const b = fieldWorldBounds(field, bodiesById);
  for (const x of [b.minX, b.maxX])
    for (const y of [b.minY, b.maxY])
      for (const h of [b.minH, b.maxH])
        if (
          Math.hypot(x - center.x, y - center.y, h - center.height) >
          doc.radius + 1e-7
        )
          throw Error("Body or field is outside the system sphere");
}
