import type { AreaAmbience } from "@sidereal/content/ambience";
import type { ZoneBand } from "@sidereal/content/zones";
import { compileZones, fieldBand, type CompiledZone } from "./zones";
import {
  chartField,
  fieldWorldBounds,
  type ChartedField,
} from "./asteroid-fields";
import {
  isProceduralFieldShape,
  systemCenter,
  type AsteroidField,
  type MapPoint,
  type SystemMapDocument,
} from "@sidereal/content/system-map";
import { DEFAULT_SPACE_VISTA } from "@sidereal/content/environment";
import { insidePolygon } from "./system-map";

/** Public presentation geometry only: never resources, population seeds or private bodies. */
export type BackgroundField = Pick<
  AsteroidField,
  | "id"
  | "x"
  | "y"
  | "height"
  | "shape"
  | "width"
  | "length"
  | "depth"
  | "vertices"
  | "backgroundId"
  | "feather"
  | "priority"
  | "ambience"
> & { band?: ZoneBand };
export interface SpaceRegion {
  center: MapPoint;
  radius: number;
  backgroundId: string;
  feather?: number;
  /** What space is like everywhere in the system; `fields` and `zones` change it. */
  ambience?: AreaAmbience;
  fields: BackgroundField[];
  zones?: CompiledZone[];
  /** The asteroid fields that everybody finds on the chart. */
  charted?: ChartedField[];
}
export interface BackgroundWeight {
  gain?: number;
  id: string;
  weight: number;
}
export { systemCenter } from "@sidereal/content/system-map";
export function spaceRegion(doc: SystemMapDocument): SpaceRegion {
  const p = systemCenter(doc);
  return {
    center: { x: p.x, y: p.y, height: p.height },
    radius: doc.radius,
    backgroundId: doc.backgroundId,
    feather: doc.feather,
    ...(doc.ambience ? { ambience: doc.ambience } : {}),
    zones: compileZones(doc),
    charted: doc.fields.map((f) => chartField(f, doc.bodies)),
    fields: doc.fields
      .filter((f) => f.backgroundId || f.ambience)
      .map((f) => {
        if (isProceduralFieldShape(f.shape)) {
          const b = fieldWorldBounds(f, doc.bodies),
            x = (b.minX + b.maxX) / 2,
            y = (b.minY + b.maxY) / 2,
            band = fieldBand(f, x, y, doc.bodies);
          return {
            ...{ id: f.id, x, y },
            ...(band ? { band } : {}),
            height: (b.minH + b.maxH) / 2,
            shape: "box" as const,
            width: Math.max(1, b.maxX - b.minX),
            length: Math.max(1, b.maxY - b.minY),
            depth: Math.max(1, b.maxH - b.minH),
            vertices: [],
            backgroundId: f.backgroundId,
            feather: f.feather,
            priority: f.priority,
            ...(f.ambience ? { ambience: f.ambience } : {}),
          };
        }
        return {
          id: f.id,
          x: f.x,
          y: f.y,
          height: f.height,
          shape: f.shape,
          width: f.width,
          length: f.length,
          depth: f.depth,
          vertices: f.vertices.map((v) => ({ ...v })),
          backgroundId: f.backgroundId,
          feather: f.feather,
          priority: f.priority,
          ...(f.ambience ? { ambience: f.ambience } : {}),
        };
      }),
  };
}
const smooth = (distance: number, feather: number) => {
  const t =
    feather > 0
      ? Math.max(0, Math.min(1, distance / feather))
      : Number(distance >= 0);
  return t * t * (3 - 2 * t);
};
function edgeDistance(
  x: number,
  y: number,
  a: { x: number; y: number },
  b: { x: number; y: number },
) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    d = dx * dx + dy * dy;
  const t = d
    ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / d))
    : 0;
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}
/** Metres from the edge, inside positive. Ships fly on one plane, so it is measured along that plane; above
 * and below, an area that is flat ends within a part of its thickness. */
export function fieldInteriorDistance(f: BackgroundField, p: MapPoint) {
  const x = p.x - f.x,
    y = p.y - f.y,
    z = p.height - f.height,
    wide = Math.min(f.width, f.length);
  if (f.shape === "ellipsoid")
    return (
      ((1 -
        Math.hypot(x / (f.width / 2), y / (f.length / 2), z / (f.depth / 2))) *
        wide) /
      2
    );
  const over = f.depth / 2 - Math.abs(z),
    depth = over < 0 ? over : over * Math.max(1, wide / f.depth);
  if (f.band) {
    const { halfM, points, radiusM } = f.band;
    let off = Infinity;
    if (radiusM !== undefined) off = Math.abs(Math.hypot(x, y) - radiusM);
    points?.slice(1).forEach((to, i) => {
      off = Math.min(off, edgeDistance(x, y, points[i]!, to));
    });
    return Math.min(halfM - off, depth);
  }
  if (f.shape === "box")
    return Math.min(
      f.width / 2 - Math.abs(x),
      f.length / 2 - Math.abs(y),
      depth,
    );
  const d = Math.min(
    ...f.vertices.map((a, i) =>
      edgeDistance(x, y, a, f.vertices[(i + 1) % f.vertices.length]),
    ),
  );
  return Math.min(insidePolygon({ x, y }, f.vertices) ? d : -d, depth);
}
/** How wide the soft edge is where the map does not say it. */
const softEdge = (f: BackgroundField) =>
  f.band
    ? Math.min(f.feather ?? Infinity, f.band.halfM * 0.6)
    : (f.feather ?? Math.min(f.width, f.length) * 0.1);
export interface AreaShare {
  readonly area: BackgroundField;
  /** 0 outside, 1 past the soft edge. */
  readonly share: number;
}
/** The areas that change something, lowest first, and how far a place lies in each. */
export function prepareSpaceAreas(region: SpaceRegion | undefined) {
  const zoneById = new Map(region?.zones?.map((z) => [z.id, z]) ?? []);
  const fields = (region?.zones?.filter((z) => !z.root) ?? region?.fields ?? [])
    .filter((f) => f.backgroundId || f.ambience)
    .sort(
      (a, b) =>
        ((a as CompiledZone).level ?? 0) - ((b as CompiledZone).level ?? 0) ||
        (a.priority ?? 0) - (b.priority ?? 0) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((f) => ({
      field: f,
      minX:
        f.x +
        (f.shape === "polygon"
          ? Math.min(...f.vertices.map((p) => p.x))
          : -f.width / 2),
      maxX:
        f.x +
        (f.shape === "polygon"
          ? Math.max(...f.vertices.map((p) => p.x))
          : f.width / 2),
      minY:
        f.y +
        (f.shape === "polygon"
          ? Math.min(...f.vertices.map((p) => p.y))
          : -f.length / 2),
      maxY:
        f.y +
        (f.shape === "polygon"
          ? Math.max(...f.vertices.map((p) => p.y))
          : f.length / 2),
    }));
  return (p: MapPoint): { system: number; areas: AreaShare[] } => {
    const areas: AreaShare[] = [];
    if (!region) return { system: 0, areas };
    const system = smooth(
      region.radius -
        Math.hypot(
          p.x - region.center.x,
          p.y - region.center.y,
          p.height - region.center.height,
        ),
      region.feather ?? Math.min(region.radius * 0.05, 100000),
    );
    if (system > 0)
      for (const { field: f, minX, maxX, minY, maxY } of fields) {
        if (
          p.x < minX ||
          p.x > maxX ||
          p.y < minY ||
          p.y > maxY ||
          Math.abs(p.height - f.height) > f.depth / 2
        )
          continue;
        let share = system;
        for (const id of (f as CompiledZone).ancestors ?? []) {
          const parent = zoneById.get(id);
          if (parent && !parent.root)
            share *= smooth(fieldInteriorDistance(parent, p), softEdge(parent));
        }
        share *= smooth(fieldInteriorDistance(f, p), softEdge(f));
        if (share > 0) areas.push({ area: f, share });
      }
    return { system, areas };
  };
}
/** Precompute deterministic ordering/bounds once for a raster or repeated position samples. */
export function prepareSpaceBackground(region: SpaceRegion | undefined) {
  const at = prepareSpaceAreas(region);
  return (p: MapPoint): BackgroundWeight[] => {
    const weights = new Map<string, number>([[DEFAULT_SPACE_VISTA, 1]]);
    const gains = new Map<string, number>();
    const overlay = (id: string | undefined, alpha: number, gain = 1) => {
      if (!id || alpha <= 0) return;
      for (const [key, w] of weights) weights.set(key, w * (1 - alpha));
      const before = weights.get(id) ?? 0;
      if (gain !== 1 || gains.has(id))
        gains.set(
          id,
          (before * (gains.get(id) ?? 1) + alpha * gain) / (before + alpha),
        );
      weights.set(id, before + alpha);
    };
    const { system, areas } = at(p);
    overlay(region?.backgroundId, system);
    for (const { area, share } of areas) {
      const factor = (area.ambience?.intensityPct ?? 100) / 100;
      overlay(
        area.backgroundId,
        share * Math.min(1, factor),
        Math.max(1, factor),
      );
    }
    return [...weights]
      .filter(([, weight]) => weight > 0)
      .map(([id, weight]) => ({
        id,
        weight,
        ...(gains.has(id) ? { gain: gains.get(id) } : {}),
      }));
  };
}
/** Deep space, system, then higher-priority fields; all weights remain normalized. */
export function resolveSpaceBackground(
  region: SpaceRegion | undefined,
  p: MapPoint,
): BackgroundWeight[] {
  return prepareSpaceBackground(region)(p);
}
