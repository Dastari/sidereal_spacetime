/**
 * Pure shared interior room/portal visibility engine (issue #291).
 *
 * Compiles a deck's `LayoutDocument` geometry (1/32 m integer layout units ->
 * ship-local metres) into a room/portal/wall visibility graph and evaluates
 * conservative room-to-room visibility + strict occlusion behind closed doors
 * and solid bulkheads.
 *
 * Ship owners receive `"owner_full"` (100% unchanged whole-ship visibility).
 * Visiting players (accepted passengers & hosted station visitors) receive
 * `"visitor_scoped"` visibility so hidden rooms never leak state across closed
 * doors or opaque partitions.
 */
import type { LayoutDocument } from "@sidereal/content/ship-layout";
import { compileLayout, type CompiledLayout } from "./layout-compiler";

/** Minimum door opening fraction (`> 0.05`) required to treat a solid door as see-through. */
export const DOOR_VISIBILITY_OPEN_FRACTION = 0.05;
/** Maximum BFS room-hop depth for visitor visibility propagation. */
export const MAX_VISIBILITY_DEPTH = 4;
/**
 * Interior doors without a server-owned leaf slide open for anybody this close to the door centre
 * (plan metres). The renderer draws those leaves and the server decides who sees through them, so
 * both read this one distance. Shorter than on a station (`STATION_DOOR_SENSE_M`, 2.2 m): ship rooms
 * are small, often four metres deep, and a longer reach would hold doors open for people who only
 * pass or work beside them (#737).
 */
export const AUTO_DOOR_APPROACH_M = 1.7;
/** Upper bound on visible rooms per query (hard cap for bounded server work). */
export const MAX_VISIBLE_ROOMS = 64;

const LAYOUT_UNITS_PER_METRE = 32;
const OBSERVER_ROOM_TOLERANCE_M = 0.08;
const POINT_ROOM_TOLERANCE_M = 0.05;
const OPEN_PASSAGE_MIN_LENGTH_M = 0.1;
const COLLINEAR_TOL_M = 0.02;
const POLY_EPS = 1e-9;

export type InteriorVisibilityMode = "owner_full" | "visitor_scoped";
export type VisibilityPortalKind = "door" | "glazed" | "open_passage";
export type Vec2 = readonly [number, number];

export interface VisibilitySegment {
  readonly id: string;
  readonly a: Vec2;
  readonly b: Vec2;
}

export interface VisibilityPortalSegment {
  readonly id: string;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly kind?: VisibilityPortalKind;
  readonly sourceId?: string;
}

export interface VisibilityPortal {
  readonly id: string;
  readonly sourceId?: string;
  readonly kind: VisibilityPortalKind;
  readonly a: Vec2;
  readonly b: Vec2;
  readonly opaqueWhenClosed: boolean;
  /**
   * The leaf or pane is glass. Glass shows the one room behind it and nothing further, unless an
   * open way leads there as well.
   */
  readonly glass: boolean;
  readonly roomIds: readonly string[];
}

export interface VisibilityRoom {
  readonly roomId: string;
  readonly polygons: readonly (readonly Vec2[])[];
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface DeckVisibilityGraph {
  readonly deckId: string;
  readonly rooms: readonly VisibilityRoom[];
  readonly solidWalls: readonly VisibilitySegment[];
  readonly portals: readonly VisibilityPortal[];
}

export interface CompileDeckVisibilityOptions {
  /** Additional transparent portals in ship-local metres (e.g. prefab `wall.glazed` / `canopy`). */
  readonly transparentPortals?: readonly VisibilityPortalSegment[];
  /** Optional mapping from layout opening ID to live door/source ID. */
  readonly doorIdMap?: Readonly<Record<string, string>>;
  /** Opening or door/source ids whose closed leaf is glass. */
  readonly glassDoorIds?: ReadonlySet<string>;
}

export interface InteriorVisibilityInput {
  readonly observerX: number;
  readonly observerY: number;
  readonly openDoorIds?: ReadonlySet<string>;
  readonly mode: InteriorVisibilityMode;
}

export interface InteriorVisibilityResult {
  readonly mode: InteriorVisibilityMode;
  readonly observerRoomIds: ReadonlySet<string>;
  readonly visibleRoomIds: ReadonlySet<string>;
  readonly visiblePortalIds: ReadonlySet<string>;
  isPointVisible(x: number, y: number): boolean;
  isRoomVisible(roomId: string): boolean;
  isPortalVisible(portalId: string): boolean;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function toMetres(p: readonly [number, number]): Vec2 {
  return [p[0] / LAYOUT_UNITS_PER_METRE, p[1] / LAYOUT_UNITS_PER_METRE];
}

function segmentLength(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  a: Vec2,
  b: Vec2,
): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= POLY_EPS * POLY_EPS) {
    const ex = px - a[0];
    const ey = py - a[1];
    return ex * ex + ey * ey;
  }
  const t = Math.max(
    0,
    Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / lenSq),
  );
  const cx = a[0] + t * dx;
  const cy = a[1] + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function pointOnSegment(px: number, py: number, a: Vec2, b: Vec2): boolean {
  const crossVal = (b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0]);
  if (Math.abs(crossVal) > POLY_EPS) return false;
  return (
    px >= Math.min(a[0], b[0]) - POLY_EPS &&
    px <= Math.max(a[0], b[0]) + POLY_EPS &&
    py >= Math.min(a[1], b[1]) - POLY_EPS &&
    py <= Math.max(a[1], b[1]) + POLY_EPS
  );
}

function pointInPolygon(
  px: number,
  py: number,
  poly: readonly Vec2[],
): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if (pointOnSegment(px, py, a, b)) return true;
    if (a[1] > py !== b[1] > py) {
      const intersectX = a[0] + ((py - a[1]) * (b[0] - a[0])) / (b[1] - a[1]);
      if (px < intersectX) hit = !hit;
    }
  }
  return hit;
}

function pointInPolygonWithTolerance(
  px: number,
  py: number,
  poly: readonly Vec2[],
  toleranceM: number,
): boolean {
  if (pointInPolygon(px, py, poly)) return true;
  if (toleranceM <= 0) return false;
  const tolSq = toleranceM * toleranceM;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (pointToSegmentDistSq(px, py, poly[j]!, poly[i]!) <= tolSq) return true;
  }
  return false;
}

function roomContainsPoint(
  room: VisibilityRoom,
  x: number,
  y: number,
  toleranceM: number,
): boolean {
  if (
    x < room.minX - toleranceM - POLY_EPS ||
    x > room.maxX + toleranceM + POLY_EPS ||
    y < room.minY - toleranceM - POLY_EPS ||
    y > room.maxY + toleranceM + POLY_EPS
  )
    return false;
  for (const poly of room.polygons) {
    if (pointInPolygonWithTolerance(x, y, poly, toleranceM)) return true;
  }
  return false;
}

function roomsContainingPoint(
  rooms: readonly VisibilityRoom[],
  x: number,
  y: number,
  toleranceM: number,
): VisibilityRoom[] {
  const out: VisibilityRoom[] = [];
  for (const room of rooms) {
    if (roomContainsPoint(room, x, y, toleranceM)) out.push(room);
  }
  return out;
}

function roomsTouchingSegment(
  rooms: readonly VisibilityRoom[],
  a: Vec2,
  b: Vec2,
): string[] {
  const len = segmentLength(a, b);
  const found = new Set<string>();
  if (len <= 1e-6) {
    for (const r of roomsContainingPoint(rooms, a[0], a[1], 0.08))
      found.add(r.roomId);
    return [...found].sort(cmp);
  }
  const nx = -(b[1] - a[1]) / len;
  const ny = (b[0] - a[0]) / len;
  const fracs = [0.25, 0.5, 0.75];
  const offsets = [0.02, -0.02, 0.08, -0.08];
  for (const f of fracs) {
    const mx = a[0] + (b[0] - a[0]) * f;
    const my = a[1] + (b[1] - a[1]) * f;
    for (const off of offsets) {
      const sx = mx + nx * off;
      const sy = my + ny * off;
      for (const room of rooms) {
        if (roomContainsPoint(room, sx, sy, 1e-4)) found.add(room.roomId);
      }
    }
  }
  return [...found].sort(cmp);
}

/**
 * Subtract any collinear overlapping cut segments from `[a, b]`.
 * Returns the remaining uncovered sub-segments of `[a, b]` longer than `minRemainingM`.
 */
function subtractCollinearSegments(
  a: Vec2,
  b: Vec2,
  cuts: readonly { readonly a: Vec2; readonly b: Vec2 }[],
  minRemainingM = 1e-4,
): [Vec2, Vec2][] {
  const len = segmentLength(a, b);
  if (len <= minRemainingM) return [];
  const ux = (b[0] - a[0]) / len;
  const uy = (b[1] - a[1]) / len;
  const nx = -uy;
  const ny = ux;

  const intervals: [number, number][] = [];
  for (const cut of cuts) {
    const da = Math.abs((cut.a[0] - a[0]) * nx + (cut.a[1] - a[1]) * ny);
    const db = Math.abs((cut.b[0] - a[0]) * nx + (cut.b[1] - a[1]) * ny);
    if (da > COLLINEAR_TOL_M || db > COLLINEAR_TOL_M) continue;
    const p0 = (cut.a[0] - a[0]) * ux + (cut.a[1] - a[1]) * uy;
    const p1 = (cut.b[0] - a[0]) * ux + (cut.b[1] - a[1]) * uy;
    const lo = Math.max(0, Math.min(p0, p1));
    const hi = Math.min(len, Math.max(p0, p1));
    if (hi - lo > 1e-5) intervals.push([lo, hi]);
  }

  if (intervals.length === 0) return [[a, b]];
  intervals.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const merged: [number, number][] = [];
  for (const iv of intervals) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1] + 1e-4) {
      last[1] = Math.max(last[1], iv[1]);
    } else {
      merged.push([iv[0], iv[1]]);
    }
  }

  const out: [Vec2, Vec2][] = [];
  let cursor = 0;
  for (const [lo, hi] of merged) {
    if (lo - cursor > minRemainingM) {
      out.push([
        [a[0] + ux * cursor, a[1] + uy * cursor],
        [a[0] + ux * lo, a[1] + uy * lo],
      ]);
    }
    cursor = Math.max(cursor, hi);
  }
  if (len - cursor > minRemainingM) {
    out.push([
      [a[0] + ux * cursor, a[1] + uy * cursor],
      [a[0] + ux * len, a[1] + uy * len],
    ]);
  }
  return out;
}

function collinearOverlapSegment(
  a1: Vec2,
  b1: Vec2,
  a2: Vec2,
  b2: Vec2,
): [Vec2, Vec2] | undefined {
  const len1 = segmentLength(a1, b1);
  const len2 = segmentLength(a2, b2);
  if (len1 <= 1e-5 || len2 <= 1e-5) return undefined;
  const ux = (b1[0] - a1[0]) / len1;
  const uy = (b1[1] - a1[1]) / len1;
  const nx = -uy;
  const ny = ux;
  const dA = Math.abs((a2[0] - a1[0]) * nx + (a2[1] - a1[1]) * ny);
  const dB = Math.abs((b2[0] - a1[0]) * nx + (b2[1] - a1[1]) * ny);
  if (dA > COLLINEAR_TOL_M || dB > COLLINEAR_TOL_M) return undefined;
  const t0 = (a2[0] - a1[0]) * ux + (a2[1] - a1[1]) * uy;
  const t1 = (b2[0] - a1[0]) * ux + (b2[1] - a1[1]) * uy;
  const lo = Math.max(0, Math.min(t0, t1));
  const hi = Math.min(len1, Math.max(t0, t1));
  if (hi - lo <= 1e-4) return undefined;
  return [
    [a1[0] + ux * lo, a1[1] + uy * lo],
    [a1[0] + ux * hi, a1[1] + uy * hi],
  ];
}

function mergeCollinearSegments(
  segments: readonly [Vec2, Vec2][],
): [Vec2, Vec2][] {
  if (segments.length <= 1) return [...segments];
  // Group by canonical oriented line (direction quantized to 1e-4, offset quantized to 1e-3).
  const groups = new Map<
    string,
    { ux: number; uy: number; origin: Vec2; intervals: [number, number][] }
  >();
  for (const [a, b] of segments) {
    const len = segmentLength(a, b);
    if (len <= 1e-5) continue;
    let ux = (b[0] - a[0]) / len;
    let uy = (b[1] - a[1]) / len;
    if (ux < -1e-6 || (Math.abs(ux) <= 1e-6 && uy < 0)) {
      ux = -ux;
      uy = -uy;
    }
    const nx = -uy;
    const ny = ux;
    const dist = a[0] * nx + a[1] * ny;
    const key = `${Math.round(ux * 10000)},${Math.round(uy * 10000)},${Math.round(dist * 1000)}`;
    let g = groups.get(key);
    if (!g) {
      g = { ux, uy, origin: [nx * dist, ny * dist], intervals: [] };
      groups.set(key, g);
    }
    const p0 = (a[0] - g.origin[0]) * ux + (a[1] - g.origin[1]) * uy;
    const p1 = (b[0] - g.origin[0]) * ux + (b[1] - g.origin[1]) * uy;
    g.intervals.push([Math.min(p0, p1), Math.max(p0, p1)]);
  }
  const merged: [Vec2, Vec2][] = [];
  for (const key of [...groups.keys()].sort(cmp)) {
    const g = groups.get(key)!;
    g.intervals.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const runs: [number, number][] = [];
    for (const iv of g.intervals) {
      const last = runs[runs.length - 1];
      if (last && iv[0] <= last[1] + 1e-3) {
        last[1] = Math.max(last[1], iv[1]);
      } else {
        runs.push([iv[0], iv[1]]);
      }
    }
    for (const [lo, hi] of runs) {
      merged.push([
        [g.origin[0] + g.ux * lo, g.origin[1] + g.uy * lo],
        [g.origin[0] + g.ux * hi, g.origin[1] + g.uy * hi],
      ]);
    }
  }
  return merged;
}

function extractRoomEdges(room: VisibilityRoom): [Vec2, Vec2][] {
  const edges: [Vec2, Vec2][] = [];
  for (const poly of room.polygons) {
    for (let i = 0; i < poly.length; i++) {
      edges.push([poly[i]!, poly[(i + 1) % poly.length]!]);
    }
  }
  return edges;
}

function detectOpenPassages(
  rooms: readonly VisibilityRoom[],
  coveredSegments: readonly { readonly a: Vec2; readonly b: Vec2 }[],
): VisibilityPortal[] {
  const portals: VisibilityPortal[] = [];
  const roomEdges = rooms.map((r) => extractRoomEdges(r));
  for (let i = 0; i < rooms.length; i++) {
    const rA = rooms[i]!;
    for (let j = i + 1; j < rooms.length; j++) {
      const rB = rooms[j]!;
      if (
        rA.maxX + COLLINEAR_TOL_M < rB.minX ||
        rB.maxX + COLLINEAR_TOL_M < rA.minX ||
        rA.maxY + COLLINEAR_TOL_M < rB.minY ||
        rB.maxY + COLLINEAR_TOL_M < rA.minY
      )
        continue;
      const shared: [Vec2, Vec2][] = [];
      for (const [a1, b1] of roomEdges[i]!) {
        for (const [a2, b2] of roomEdges[j]!) {
          const ov = collinearOverlapSegment(a1, b1, a2, b2);
          if (ov) shared.push(ov);
        }
      }
      if (shared.length === 0) continue;
      const mergedShared = mergeCollinearSegments(shared);
      let idx = 0;
      for (const [sa, sb] of mergedShared) {
        const uncovered = subtractCollinearSegments(
          sa,
          sb,
          coveredSegments,
          OPEN_PASSAGE_MIN_LENGTH_M,
        );
        for (const [ua, ub] of uncovered) {
          portals.push({
            id: `open-passage:${rA.roomId}:${rB.roomId}:${idx++}`,
            kind: "open_passage",
            a: ua,
            b: ub,
            opaqueWhenClosed: false,
            glass: false,
            roomIds: [rA.roomId, rB.roomId],
          });
        }
      }
    }
  }
  return portals;
}

function segmentIntersectsOccluder(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  occ: { readonly a: Vec2; readonly b: Vec2 },
): boolean {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = occ.b[0] - occ.a[0];
  const sy = occ.b[1] - occ.a[1];
  const denom = rx * sy - ry * sx;
  const qpx = occ.a[0] - ax;
  const qpy = occ.a[1] - ay;
  const T_EPS = 1e-4;
  const U_EPS = 1e-4;

  if (Math.abs(denom) > 1e-9) {
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * ry - qpy * rx) / denom;
    return t > T_EPS && t < 1 - T_EPS && u >= -U_EPS && u <= 1 + U_EPS;
  }

  // Parallel / collinear check: block only if the occluder lies directly on the ray
  // line and strictly overlaps the interior of (A, B).
  const rayLenSq = rx * rx + ry * ry;
  if (rayLenSq <= 1e-12) return false;
  const perp = Math.abs(qpx * ry - qpy * rx) / Math.sqrt(rayLenSq);
  if (perp > 1e-4) return false;
  const t0 = (qpx * rx + qpy * ry) / rayLenSq;
  const t1 = ((occ.b[0] - ax) * rx + (occ.b[1] - ay) * ry) / rayLenSq;
  const lo = Math.max(T_EPS, Math.min(t0, t1));
  const hi = Math.min(1 - T_EPS, Math.max(t0, t1));
  return hi - lo > 1e-3;
}

export function segmentBlockedByOccluders(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  occluders: readonly { readonly a: Vec2; readonly b: Vec2 }[],
): boolean {
  if (Math.hypot(bx - ax, by - ay) <= 1e-6) return false;
  for (const occ of occluders) {
    if (segmentIntersectsOccluder(ax, ay, bx, by, occ)) return true;
  }
  return false;
}

/**
 * Compile a `LayoutDocument` deck into a pure 2D visibility graph in ship-local metres.
 *
 * - Extracts room polygons from `compileLayout(layout)` with fallback to explicit `room.tileIds`.
 * - Converts partitions to metres and subtracts openings + `transparentPortals` to form
 *   `solidWalls`, `door` portals, and `glazed` portals.
 * - Includes exterior hull perimeter segments in `solidWalls` so L-shaped/notched hull corners
 *   occlude sightlines accurately.
 * - Detects `open_passage` portals along uncovered shared room boundaries (> 0.1 m).
 */
export function compileDeckVisibilityGraph(
  layout: LayoutDocument,
  deckId: string,
  options?: CompileDeckVisibilityOptions,
): DeckVisibilityGraph {
  const tilePolys = new Map<string, readonly Vec2[]>();
  for (const tile of layout.tiles ?? []) {
    if (tile.deckId !== deckId || !Array.isArray(tile.vertices)) continue;
    tilePolys.set(tile.id, tile.vertices.map(toMetres));
  }

  let compiled: CompiledLayout | undefined;
  const compiledRoomTiles = new Map<string, readonly string[]>();
  try {
    compiled = compileLayout(layout);
    for (const room of compiled.rooms) {
      compiledRoomTiles.set(room.id, room.tileIds);
    }
  } catch {
    compiled = undefined;
  }

  const rooms: VisibilityRoom[] = [];
  for (const room of layout.rooms ?? []) {
    if (room.deckId !== deckId) continue;
    const tileIds = compiledRoomTiles.get(room.id) ?? room.tileIds ?? [];
    const polygons: (readonly Vec2[])[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const tileId of tileIds) {
      const poly = tilePolys.get(tileId);
      if (!poly || poly.length < 3) continue;
      polygons.push(poly);
      for (const [vx, vy] of poly) {
        if (vx < minX) minX = vx;
        if (vy < minY) minY = vy;
        if (vx > maxX) maxX = vx;
        if (vy > maxY) maxY = vy;
      }
    }
    if (polygons.length > 0) {
      rooms.push({ roomId: room.id, polygons, minX, maxX, minY, maxY });
    }
  }
  rooms.sort((a, b) => cmp(a.roomId, b.roomId));

  const doorIdMap = options?.doorIdMap;
  const transparentInputs = options?.transparentPortals ?? [];

  const portals: VisibilityPortal[] = [];
  const solidWalls: VisibilitySegment[] = [];

  // 1. Register transparent portals (glazed walls / canopies).
  const transparentCuts: { a: Vec2; b: Vec2 }[] = [];
  for (const tp of transparentInputs) {
    if (segmentLength(tp.a, tp.b) <= 1e-4) continue;
    transparentCuts.push({ a: tp.a, b: tp.b });
    portals.push({
      id: tp.id,
      ...(tp.sourceId ? { sourceId: tp.sourceId } : {}),
      kind: tp.kind ?? "glazed",
      a: tp.a,
      b: tp.b,
      opaqueWhenClosed: false,
      glass: (tp.kind ?? "glazed") === "glazed",
      roomIds: roomsTouchingSegment(rooms, tp.a, tp.b),
    });
  }

  // 2. Register partition openings (doors / passages).
  const deckOpenings = (layout.openings ?? []).filter(
    (o) => o.deckId === deckId,
  );
  const openingCutsByPartition = new Map<string, { a: Vec2; b: Vec2 }[]>();
  const allOpeningCuts: { a: Vec2; b: Vec2 }[] = [];

  for (const opening of deckOpenings) {
    const a = toMetres(opening.a);
    const b = toMetres(opening.b);
    if (segmentLength(a, b) <= 1e-4) continue;
    const cut = { a, b };
    allOpeningCuts.push(cut);
    const list = openingCutsByPartition.get(opening.partitionId) ?? [];
    list.push(cut);
    openingCutsByPartition.set(opening.partitionId, list);

    const mappedDoorId = doorIdMap?.[opening.id];
    const inferredPrefabDoorId =
      !mappedDoorId && opening.id.startsWith("opening-")
        ? opening.id.slice("opening-".length)
        : undefined;
    const sourceId = mappedDoorId ?? inferredPrefabDoorId;
    const isDoor =
      opening.kind === "door" ||
      opening.kind === "airlock" ||
      mappedDoorId !== undefined ||
      inferredPrefabDoorId !== undefined;

    portals.push({
      id: opening.id,
      ...(sourceId ? { sourceId } : {}),
      kind: isDoor ? "door" : "open_passage",
      a,
      b,
      opaqueWhenClosed: isDoor,
      glass:
        isDoor &&
        !!options?.glassDoorIds &&
        (options.glassDoorIds.has(opening.id) ||
          (sourceId !== undefined && options.glassDoorIds.has(sourceId))),
      roomIds: roomsTouchingSegment(rooms, a, b),
    });
  }

  // 3. Extract partition solid wall segments (subtracting openings & transparent portals).
  const deckPartitions = (layout.partitions ?? []).filter(
    (p) => p.deckId === deckId,
  );
  for (const partition of deckPartitions) {
    const a = toMetres(partition.a);
    const b = toMetres(partition.b);
    if (segmentLength(a, b) <= 1e-4) continue;
    if (partition.seal === "open-divider") {
      // Half-walls / waist-high open dividers allow sightlines over them.
      portals.push({
        id: `open-divider:${partition.id}`,
        kind: "open_passage",
        a,
        b,
        opaqueWhenClosed: false,
        glass: false,
        roomIds: roomsTouchingSegment(rooms, a, b),
      });
      continue;
    }
    const cuts = [
      ...(openingCutsByPartition.get(partition.id) ?? []),
      ...transparentCuts,
    ];
    const remaining = subtractCollinearSegments(a, b, cuts, 1e-4);
    for (let i = 0; i < remaining.length; i++) {
      const [sa, sb] = remaining[i]!;
      solidWalls.push({
        id: `partition:${partition.id}:${i}`,
        a: sa,
        b: sb,
      });
    }
  }

  // 4. Include exterior hull perimeter walls so notched/L-shaped exteriors occlude LOS.
  const perimeterWalls =
    compiled?.walls.filter(
      (w) => w.deckId === deckId && w.source === "perimeter",
    ) ?? [];
  for (let i = 0; i < perimeterWalls.length; i++) {
    const w = perimeterWalls[i]!;
    const a = toMetres(w.a);
    const b = toMetres(w.b);
    const remaining = subtractCollinearSegments(
      a,
      b,
      [...allOpeningCuts, ...transparentCuts],
      1e-4,
    );
    for (let j = 0; j < remaining.length; j++) {
      const [sa, sb] = remaining[j]!;
      solidWalls.push({
        id: `perimeter:${w.key}:${j}`,
        a: sa,
        b: sb,
      });
    }
  }

  // 5. Detect open_passage portals along uncovered shared room boundaries (> 0.1 m).
  const coveredForPassages: { a: Vec2; b: Vec2 }[] = [
    ...solidWalls,
    ...portals,
  ];
  const openPassages = detectOpenPassages(rooms, coveredForPassages);
  portals.push(...openPassages);

  solidWalls.sort((a, b) => cmp(a.id, b.id));
  portals.sort((a, b) => cmp(a.id, b.id));

  return {
    deckId,
    rooms,
    solidWalls,
    portals,
  };
}

type PortalSight = "opaque" | "glass" | "open";

export function portalSight(
  portal: VisibilityPortal,
  openDoorIds: ReadonlySet<string>,
): PortalSight {
  if (portal.kind === "glazed")
    return portal.glass && !openDoorIds.has("pane:" + portal.id)
      ? "glass"
      : "open";
  if (
    !portal.opaqueWhenClosed ||
    openDoorIds.has(portal.id) ||
    (portal.sourceId !== undefined && openDoorIds.has(portal.sourceId))
  )
    return "open";
  return portal.glass ? "glass" : "opaque";
}

function hasPortalLos(
  observerX: number,
  observerY: number,
  portal: VisibilityPortal,
  occluders: readonly { readonly a: Vec2; readonly b: Vec2 }[],
): boolean {
  const sampleFracs = [0.5, 0.25, 0.75];
  for (const f of sampleFracs) {
    const px = portal.a[0] + (portal.b[0] - portal.a[0]) * f;
    const py = portal.a[1] + (portal.b[1] - portal.a[1]) * f;
    if (!segmentBlockedByOccluders(observerX, observerY, px, py, occluders))
      return true;
  }
  return false;
}

/** The rooms `isPointVisible` puts this point in. None: only an exact line of sight can tell. */
export function roomIdsAtPoint(
  graph: DeckVisibilityGraph,
  x: number,
  y: number,
): string[] {
  return roomsContainingPoint(graph.rooms, x, y, POINT_ROOM_TOLERANCE_M).map(
    (room) => room.roomId,
  );
}

/**
 * Evaluate room, portal, and point visibility for an observer on a compiled deck graph.
 *
 * - `"owner_full"`: returns all rooms/portals visible and `isPointVisible() => true`.
 * - `"visitor_scoped"`: runs conservative BFS from observer room(s) through open doors and open
 *   passages (depth 1 conservative; depth >= 2 requires unobstructed LOS to the connecting
 *   portal), while strictly occluding behind closed doors and solid walls. Glass then adds the one
 *   room behind it for every room reached that way, and never leads further.
 */
export function computeInteriorVisibility(
  graph: DeckVisibilityGraph,
  input: InteriorVisibilityInput,
): InteriorVisibilityResult {
  const observerRooms =
    Number.isFinite(input.observerX) && Number.isFinite(input.observerY)
      ? roomsContainingPoint(
          graph.rooms,
          input.observerX,
          input.observerY,
          OBSERVER_ROOM_TOLERANCE_M,
        )
      : [];
  const observerRoomIds = new Set<string>(observerRooms.map((r) => r.roomId));

  if (input.mode === "owner_full") {
    const visibleRoomIds = new Set<string>(graph.rooms.map((r) => r.roomId));
    const visiblePortalIds = new Set<string>(graph.portals.map((p) => p.id));
    return {
      mode: "owner_full",
      observerRoomIds,
      visibleRoomIds,
      visiblePortalIds,
      isPointVisible: () => true,
      isRoomVisible: () => true,
      isPortalVisible: () => true,
    };
  }

  const openDoorIds = input.openDoorIds ?? new Set<string>();
  const activeOccluders: { readonly a: Vec2; readonly b: Vec2 }[] = [
    ...graph.solidWalls,
  ];
  const openPortalsByRoom = new Map<string, VisibilityPortal[]>();
  const glassPortalsByRoom = new Map<string, VisibilityPortal[]>();

  for (const portal of graph.portals) {
    const sight = portalSight(portal, openDoorIds);
    if (sight === "opaque") {
      activeOccluders.push(portal);
    } else if (portal.roomIds.length >= 2) {
      const byRoom = sight === "glass" ? glassPortalsByRoom : openPortalsByRoom;
      for (const roomId of portal.roomIds) {
        const list = byRoom.get(roomId) ?? [];
        list.push(portal);
        byRoom.set(roomId, list);
      }
    }
  }

  const visibleRoomIds = new Set<string>();
  const queue: { roomId: string; depth: number }[] = [];
  for (const roomId of observerRoomIds) {
    if (visibleRoomIds.size >= MAX_VISIBLE_ROOMS) break;
    visibleRoomIds.add(roomId);
    queue.push({ roomId, depth: 0 });
  }

  const reached: { roomId: string; depth: number }[] = [];
  const lookThrough = (
    from: { roomId: string; depth: number },
    portals: readonly VisibilityPortal[] | undefined,
    found: (roomId: string) => void,
  ) => {
    for (const portal of portals ?? []) {
      for (const neighborId of portal.roomIds) {
        if (visibleRoomIds.size >= MAX_VISIBLE_ROOMS) return;
        if (neighborId === from.roomId || visibleRoomIds.has(neighborId))
          continue;
        if (
          from.depth > 0 &&
          !hasPortalLos(
            input.observerX,
            input.observerY,
            portal,
            activeOccluders,
          )
        )
          continue;
        visibleRoomIds.add(neighborId);
        found(neighborId);
      }
    }
  };
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (current.depth >= MAX_VISIBILITY_DEPTH) continue;
    reached.push(current);
    lookThrough(current, openPortalsByRoom.get(current.roomId), (roomId) =>
      queue.push({ roomId, depth: current.depth + 1 }),
    );
  }
  // Glass last: a room that also has an open way in was already walked through above.
  for (const room of reached)
    lookThrough(room, glassPortalsByRoom.get(room.roomId), () => {});

  const visiblePortalIds = new Set<string>();
  const visiblePortalAliases = new Set<string>();
  for (const portal of graph.portals) {
    const touchesVisibleRoom = portal.roomIds.some((rid) =>
      visibleRoomIds.has(rid),
    );
    const unroomedDirectLos =
      portal.roomIds.length === 0 &&
      Number.isFinite(input.observerX) &&
      Number.isFinite(input.observerY) &&
      hasPortalLos(input.observerX, input.observerY, portal, activeOccluders);
    if (touchesVisibleRoom || unroomedDirectLos) {
      visiblePortalIds.add(portal.id);
      if (portal.sourceId !== undefined)
        visiblePortalAliases.add(portal.sourceId);
    }
  }

  return {
    mode: "visitor_scoped",
    observerRoomIds,
    visibleRoomIds,
    visiblePortalIds,
    isRoomVisible(roomId: string): boolean {
      return visibleRoomIds.has(roomId);
    },
    isPortalVisible(portalId: string): boolean {
      return (
        visiblePortalIds.has(portalId) || visiblePortalAliases.has(portalId)
      );
    },
    isPointVisible(x: number, y: number): boolean {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(input.observerX) ||
        !Number.isFinite(input.observerY)
      )
        return false;
      if (graph.rooms.length === 0) {
        if (activeOccluders.length === 0) return true;
        return !segmentBlockedByOccluders(
          input.observerX,
          input.observerY,
          x,
          y,
          activeOccluders,
        );
      }
      const containing = roomsContainingPoint(
        graph.rooms,
        x,
        y,
        POINT_ROOM_TOLERANCE_M,
      );
      if (containing.length > 0) {
        return containing.some((r) => visibleRoomIds.has(r.roomId));
      }
      return !segmentBlockedByOccluders(
        input.observerX,
        input.observerY,
        x,
        y,
        activeOccluders,
      );
    },
  };
}
