import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import {
  prefabOrigin,
  volumeGeometry,
  type ShipPrefabDocumentV1,
} from "@sidereal/content/ship-prefab";
import type { SurfacePattern } from "@sidereal/content/ship-themes";
import {
  PatternPaint,
  SHIP_PLATES,
  bakePattern,
  type PatternBand,
  type SurfacePlate,
} from "../surface-pattern";

type Vec3 = readonly [number, number, number];
/** Only plain hull paint takes the pattern. Glass, lamps, bare metal and dark gaps never do. */
const PAINT = new Set(["primary", "secondary", "accent", "trim"]);
/** The part of a hull side, in metres above the keel plane, that a side band may use. */
const SIDE_BASE = 0.3;

interface Edge {
  id: number;
  length: number;
  /** Renderer frame: along the edge, out of the hull, and how far along and out it lies. */
  along: Vec3;
  out: Vec3;
  from: number;
  at: number;
  /** One of the long sides, whose roof edge carries a band. */
  roof: boolean;
}

/** Straight stretches of the walkable hull's outline. Wings, pods and plates are left out. */
function hullEdges(doc: ShipPrefabDocumentV1): Edge[] {
  const origin = prefabOrigin(doc);
  const edges: Edge[] = [];
  for (const volume of doc.volumes) {
    if (volume.kind !== "hull" || volume.height === "pod") continue;
    const loop = volumeGeometry(volume).outline?.outer ?? [];
    let area = 0;
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i],
        b = loop[(i + 1) % loop.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const turn = Math.sign(area);
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i],
        b = loop[(i + 1) % loop.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length < 2 - 1e-6) continue;
      const x = (b[0] - a[0]) / length,
        y = (b[1] - a[1]) / length;
      // Plan (x fore, y port) to renderer: X = origin y - y, Z = origin x - x.
      const along: Vec3 = [-y, 0, -x],
        out: Vec3 = [turn * x, 0, -turn * y];
      const start: Vec3 = [origin[1] - a[1], 0, origin[0] - a[0]];
      edges.push({
        id: edges.length,
        length,
        along,
        out,
        from: start[0] * along[0] + start[2] * along[2],
        at: start[0] * out[0] + start[2] * out[2],
        roof: length >= 4 && Math.abs(x) > 0.99,
      });
    }
  }
  return edges;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Bands for any hull, built or bought: along the roof edge on both long sides, and round the lower
 * side wherever the plates are large enough.
 */
export function shipPatternBands(
  doc: ShipPrefabDocumentV1,
  pattern: SurfacePattern,
) {
  const edges = hullEdges(doc);
  const cell = pattern.cell.ship,
    rows = pattern.rows;
  const reach = (centre: Vec3, normal: Vec3) => {
    const top = normal[1] > 0.9;
    if (
      !top &&
      (Math.abs(normal[1]) > 0.85 ||
        centre[1] < SIDE_BASE - 0.5 ||
        centre[1] > SIDE_BASE + rows * cell + 0.5)
    )
      return false;
    for (const e of edges) {
      if (top && !e.roof) continue;
      const along = dot(centre, e.along) - e.from;
      if (along < -1 || along > e.length + 1) continue;
      const out = dot(centre, e.out) - e.at;
      if (top ? out > 0.05 || out < -rows * cell : Math.abs(out) > 1.3)
        continue;
      if (top || dot(normal, e.out) > 0.5) return true;
    }
    return false;
  };
  const place = (plate: SurfacePlate): PatternBand | undefined => {
    const up = plate.normal[1];
    for (const e of edges) {
      const along = dot(plate.centre, e.along) - e.from,
        out = dot(plate.centre, e.out) - e.at;
      if (along < 0 || along > e.length) continue;
      if (up > 0.95 && e.roof && out < 0.05 && out > -rows * cell)
        return {
          id: `roof:${e.id}`,
          along: e.along,
          up: e.out,
          base: e.at - rows * cell,
          rows,
          cell,
          fit: true,
        };
      if (
        Math.abs(up) < 0.8 &&
        dot(plate.normal, e.out) > 0.55 &&
        Math.abs(out) < 1.2
      )
        return {
          id: `side:${e.id}`,
          along: e.along,
          up: [0, 1, 0],
          base: SIDE_BASE,
          rows,
          cell,
        };
    }
    return undefined;
  };
  return { place, reach };
}

interface Range {
  material: string;
  role: string;
  indexStart: number;
  indexCount: number;
}
const placements = (mesh: Mesh) =>
  (mesh.metadata?.authoredStudy?.placementRanges ?? []) as Range[];

/**
 * The pattern on one built ship. Every ship build has its own materials, and the marks are on its
 * own vertices, so two ships with different patterns never mix.
 */
export function shipPatternLayer(doc: ShipPrefabDocumentV1) {
  const paints = new Map<PBRMaterial, PatternPaint>();
  let baked: string | undefined;
  const bake = (all: readonly Mesh[], pattern: SurfacePattern) => {
    const meshes = all.filter((m) => m.getTotalIndices() > 0);
    const { place, reach } = shipPatternBands(doc, pattern);
    const parts = meshes.map((mesh) => ({
      mesh,
      painted: placements(mesh)
        .filter(
          (r) =>
            !mesh.metadata?.orbitalJoint &&
            PAINT.has(r.material) &&
            r.role !== "equipment",
        )
        .map((r) => ({ start: r.indexStart, count: r.indexCount })),
    }));
    for (const { material } of bakePattern(parts, place, SHIP_PLATES, reach))
      if (material instanceof PBRMaterial && !paints.has(material))
        paints.set(material, new PatternPaint(material, pattern));
  };
  return (meshes: readonly Mesh[], pattern: SurfacePattern | undefined) => {
    const layout = pattern && JSON.stringify([pattern.rows, pattern.cell.ship]);
    if (pattern && layout !== baked) {
      bake(meshes, pattern);
      baked = layout;
    }
    for (const paint of paints.values()) paint.setPattern(pattern);
  };
}
