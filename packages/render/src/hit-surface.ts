import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { G, insidePolygon } from "@sidereal/content/construction-grammar";
import {
  objectMaterial,
  type HitMaterial,
} from "@sidereal/content/weapon-feel";
import type { BeamHitKind, PrefabBeamModel } from "@sidereal/sim/prefab-beam";

/**
 * Which face an accepted shot stopped at. The server sends only the end point; this reads the face
 * off the same compiled structure the server cast against. It never moves the end, and an end that
 * matches no face is simply unknown.
 */
export interface HitSurface {
  material: HitMaterial;
  /** Outward normal in the effect frame (x, height, -y), towards the shooter. */
  normal: Vector3;
}
export type HitSurfaceQuery = (
  from: readonly [number, number],
  end: readonly [number, number],
  /** Height of the end above the deck floor, metres. */
  height: number,
) => HitSurface | undefined;

/** Level distance from a place along a unit direction to the nearest wall, or `maxM`. */
export type WallQuery = (
  from: readonly [number, number],
  along: readonly [number, number],
  maxM: number,
) => number;

const FLOOR_TOP_M = G.deck.floorTopTexels / 16;
/** How far either side of the end a face may lie: rounding, and a thick partition's half. */
const REACH_M = 0.34;
const SEGMENT: Partial<Record<BeamHitKind, HitMaterial>> = {
  wall: "wall",
  glass: "glass",
  hull: "hull",
  ship: "hull",
  hatch: "door",
};

export function createHitSurface(
  model: PrefabBeamModel,
  /** Component or design id of an object in the model, by its model id. */
  designOf: (objectId: string) => string | null | undefined = () => undefined,
  /** Material of a wall line by its id, where its kind alone does not tell. */
  segmentOf: (segmentId: string) => HitMaterial | undefined = () => undefined,
): HitSurfaceQuery {
  return (from, end, height) => {
    const dx = end[0] - from[0],
      dy = end[1] - from[1],
      length = Math.hypot(dx, dy);
    if (!(length > 1e-6)) return undefined;
    if (height < 0.025) return { material: "floor", normal: Vector3.Up() };
    const ux = dx / length,
      uy = dy / length;
    const z = FLOOR_TOP_M + height;
    let nearest = REACH_M,
      best: HitSurface | undefined;
    /** Consider the face a-b, whose visible side stands `half` in front of the line. */
    const face = (
      a: readonly number[],
      b: readonly number[],
      half: number,
      material: () => HitMaterial,
    ) => {
      const ex = b[0] - a[0],
        ey = b[1] - a[1],
        l = Math.hypot(ex, ey);
      if (l < 1e-6) return;
      let nx = -ey / l,
        ny = ex / l,
        facing = ux * nx + uy * ny;
      if (facing > 0) {
        nx = -nx;
        ny = -ny;
        facing = -facing;
      }
      // Along the face within its ends (a little over, for corners), and at the right depth.
      const along = ((end[0] - a[0]) * ex + (end[1] - a[1]) * ey) / l;
      if (along < -0.08 || along > l + 0.08) return;
      const depth = (end[0] - a[0]) * nx + (end[1] - a[1]) * ny;
      // Of two that fit, the one more square to the shot; never one seen edge on.
      const off = Math.abs(depth - half) + facing * 0.02;
      if (off >= nearest || facing > -0.01) return;
      nearest = off;
      best = { material: material(), normal: new Vector3(nx, 0, -ny) };
    };
    for (const s of model.segments)
      face(
        s.a,
        s.b,
        s.halfM,
        () => segmentOf(s.id) ?? SEGMENT[s.kind] ?? "hull",
      );
    for (const d of model.interiorDoors ?? [])
      face(d.a, d.b, d.halfM, () => "door");
    for (const o of model.objects) {
      if (z < o.z[0] - 0.03 || z > o.z[1] + 0.03) continue;
      const material = () => objectMaterial(o.design ?? designOf(o.id));
      o.polygon.forEach((p, i) =>
        face(p, o.polygon[(i + 1) % o.polygon.length], 0, material),
      );
    }
    if (nearest <= 0.03) return best;
    // Not on any side: coming down onto something's top.
    for (const o of model.objects)
      if (
        Math.abs(z - o.z[1]) < 0.012 &&
        insidePolygon(o.polygon, end[0], end[1])
      )
        return {
          material: objectMaterial(o.design ?? designOf(o.id)),
          normal: Vector3.Up(),
        };
    // A sloped nose leans over the shot: take the slope from its height profile.
    for (const tile of model.bow) {
      if (!insidePolygon(tile.polygon, end[0], end[1])) continue;
      const [lo, hi] = tile.heights([end[0], end[1]]);
      const roof = Math.abs(z - hi) < Math.abs(z - lo);
      if (Math.min(Math.abs(z - hi), Math.abs(z - lo)) > 0.12) continue;
      const h = 0.04;
      const at = (x: number, y: number) =>
        tile.heights([end[0] + x, end[1] + y])[roof ? 1 : 0];
      const gx = (at(h, 0) - at(-h, 0)) / (2 * h),
        gy = (at(0, h) - at(0, -h)) / (2 * h);
      const side = roof ? 1 : -1;
      const normal = new Vector3(gx * side, -side, -gy * side).normalize();
      if (Number.isFinite(normal.x) && normal.x * ux - normal.z * uy < 0)
        return { material: "hull", normal };
    }
    return best;
  };
}

/** Walls and shut doors of the same structure, for loose pieces. Furniture does not stop them. */
export function createWallQuery(
  model: Pick<PrefabBeamModel, "segments" | "interiorDoors">,
): WallQuery {
  const lines = [...model.segments, ...(model.interiorDoors ?? [])];
  return ([x, y], [ux, uy], maxM) => {
    let nearest = maxM;
    for (const { a, b, halfM } of lines) {
      const ex = b[0] - a[0],
        ey = b[1] - a[1];
      const cross = ux * ey - uy * ex;
      if (Math.abs(cross) < 1e-9) continue;
      const px = a[0] - x,
        py = a[1] - y;
      const t = (px * ey - py * ex) / cross,
        s = (px * uy - py * ux) / cross;
      if (t <= 0 || s < 0 || s > 1) continue;
      // Up to its visible face, less the size of a piece.
      const skin = (halfM + 0.03) * (Math.hypot(ex, ey) / Math.abs(cross));
      nearest = Math.min(nearest, Math.max(0, t - skin));
    }
    return nearest;
  };
}
