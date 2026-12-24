import type { Scene } from "@babylonjs/core/scene";
import { STRUCTURAL_HIDDEN } from "./structural-hidden";
import type { AuthoredPrimitive } from "./wayfarer-authored-study";

/** The pieces that repeat over whole ships. */
export const STRUCTURAL_PIECES = [
  "hull.straight.a",
  "hull.straight.b",
  "hull.straight.c",
  "wall.straight.a",
  "wall.straight.b",
  "wall.straight.c",
  "canopy.straight",
  "post.normal",
  "floor.square.plate",
  "floor.slope1.plate",
  "floor.slope2.plate",
  "roof.square.plate",
] as const;
const structural = new Set<string>(STRUCTURAL_PIECES);
const gameplay = new WeakSet<Scene>();
export function configureStructuralDetail(
  scene: Scene,
  params?: URLSearchParams,
) {
  if (params?.get("shipDetail") !== "full") gameplay.add(scene);
}

export const usesStructuralDetail = (scene: Scene) => gameplay.has(scene);

// The template kit repeats the same GLB primitive across hundreds of tiles.
// Cache only the immutable local shape. Clips, transforms, UVs and placement
// ranges are still resolved independently for each occurrence.
const cache = new WeakMap<AuthoredPrimitive, AuthoredPrimitive>();
const closed = new WeakMap<AuthoredPrimitive, AuthoredPrimitive>();
const hullExteriorOnly = new WeakMap<AuthoredPrimitive, AuthoredPrimitive>();
const baseUndersideOnly = new WeakMap<AuthoredPrimitive, AuthoredPrimitive>();
const floorTopOnly = new WeakMap<AuthoredPrimitive, AuthoredPrimitive>();
export type StructuralFaceMode =
  "all" | "hull-exterior" | "base-underside" | "floor-top";
/** A piece that a plane cuts open shows its inside, so it keeps every triangle. */
export function structuralDetail(
  scene: Scene,
  piece: string,
  material: string,
  source: AuthoredPrimitive,
  cut = false,
  faceMode: StructuralFaceMode = "all",
) {
  if (
    !gameplay.has(scene) ||
    !structural.has(piece) ||
    material.startsWith("glass")
  )
    return source;
  let result = cache.get(source);
  if (!result) {
    result = reduceMicroBevels(source);
    cache.set(source, result);
  }
  if (!cut) {
    let outside = closed.get(source);
    if (!outside) {
      outside = dropHidden(piece, material, result);
      closed.set(source, outside);
    }
    result = outside;
  }
  if (faceMode === "hull-exterior" && piece.startsWith("hull.straight.")) {
    let exterior = hullExteriorOnly.get(result);
    if (!exterior) {
      exterior = dropHullInterior(result);
      hullExteriorOnly.set(result, exterior);
    }
    return exterior;
  }
  if (
    faceMode === "base-underside" &&
    (piece === "floor.square.plate" ||
      piece === "floor.slope1.plate" ||
      piece === "floor.slope2.plate")
  ) {
    let underside = baseUndersideOnly.get(result);
    if (!underside) {
      underside = dropCoveredBaseTop(piece, result);
      baseUndersideOnly.set(result, underside);
    }
    return underside;
  }
  if (faceMode === "floor-top" && piece === "floor.square.plate") {
    let top = floorTopOnly.get(result);
    if (!top) {
      top = dropFloorUnderside(result);
      floorTopOnly.set(result, top);
    }
    return top;
  }
  return result;
}

/** In flight or on sealed uninhabited wings, the cabin-side lining behind the
 * outer hull bulkhead (local Z >= 0.05 m, strictly below the 17 cm roof slab
 * band Y >= 0.83 m) cannot be seen from outside (#626). */
export function dropHullInterior(source: AuthoredPrimitive): AuthoredPrimitive {
  const { positions, indices } = source;
  let dropCount = 0;
  const keep = new Uint8Array(indices.length / 3);
  for (let t = 0; t < keep.length; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    const z0 = positions[i0 + 2];
    const z1 = positions[i1 + 2];
    const z2 = positions[i2 + 2];
    const maxY = Math.max(
      positions[i0 + 1],
      positions[i1 + 1],
      positions[i2 + 1],
    );
    if (z0 >= 0.05 && z1 >= 0.05 && z2 >= 0.05 && maxY < 0.83) {
      dropCount++;
    } else {
      keep[t] = 1;
    }
  }
  if (!dropCount) return source;
  return keepTriangles(source, (t) => keep[t] === 1);
}

/** A hull `:base` plate sealed directly beneath a solid deck floor keeps its
 * watertight slab shell (belly, outer rim, and flat sub-plate top at Y < -0.02)
 * while dropping raised top ribbing and trim sealed inside the underfloor (#626). */
export function dropCoveredBaseTop(
  piece: string,
  source: AuthoredPrimitive,
): AuthoredPrimitive {
  const { positions, normals, indices } = source;
  const maxX = piece === "floor.slope2.plate" ? 2 : 1;
  let dropCount = 0;
  const keep = new Uint8Array(indices.length / 3);
  for (let t = 0; t < keep.length; t++) {
    const i0 = indices[t * 3] * 3;
    const i1 = indices[t * 3 + 1] * 3;
    const i2 = indices[t * 3 + 2] * 3;
    const ny = (normals[i0 + 1] + normals[i1 + 1] + normals[i2 + 1]) / 3;
    const maxY = Math.max(
      positions[i0 + 1],
      positions[i1 + 1],
      positions[i2 + 1],
    );
    if (ny < -0.5) {
      keep[t] = 1;
      continue;
    }
    if (ny > 0.5) {
      if (maxY < -0.02) keep[t] = 1;
      else dropCount++;
      continue;
    }
    // Keep vertical slab perimeter faces that reach the belly slab body; drop
    // interior raised deck ribbing and trim lips sealed inside the underfloor.
    const minY = Math.min(
      positions[i0 + 1],
      positions[i1 + 1],
      positions[i2 + 1],
    );
    if (minY > -0.02) {
      dropCount++;
      continue;
    }
    if (piece === "floor.square.plate") {
      const xs = [positions[i0], positions[i1], positions[i2]];
      const zs = [positions[i0 + 2], positions[i1 + 2], positions[i2 + 2]];
      const onEdge =
        xs.every((v) => Math.abs(v) < 0.002) ||
        xs.every((v) => Math.abs(v - maxX) < 0.002) ||
        zs.every((v) => Math.abs(v) < 0.002) ||
        zs.every((v) => Math.abs(v + 1) < 0.002);
      if (onEdge) keep[t] = 1;
      else dropCount++;
    } else {
      keep[t] = 1;
    }
  }
  if (!dropCount) return source;
  return keepTriangles(source, (t) => keep[t] === 1);
}

/** A deck `:floor` plate sits directly above `:base`; its downward face cannot be seen. */
export function dropFloorUnderside(
  source: AuthoredPrimitive,
): AuthoredPrimitive {
  const { normals, indices } = source;
  let dropCount = 0;
  const keep = new Uint8Array(indices.length / 3);
  for (let t = 0; t < keep.length; t++) {
    const ny =
      (normals[indices[t * 3] * 3 + 1] +
        normals[indices[t * 3 + 1] * 3 + 1] +
        normals[indices[t * 3 + 2] * 3 + 1]) /
      3;
    if (ny < -0.7) dropCount++;
    else keep[t] = 1;
  }
  if (!dropCount) return source;
  return keepTriangles(source, (t) => keep[t] === 1);
}

/** Tells the parts of a piece apart: their triangles and where those lie. */
export function partMark(positions: number[], indices: number[]) {
  let sum = 0;
  for (let i = 0; i < indices.length; i++) {
    const at = indices[i] * 3;
    sum +=
      ((i % 7) + 1) *
      (positions[at] + 2 * positions[at + 1] + 3 * positions[at + 2]);
  }
  return `${indices.length / 3}:${sum.toFixed(3)}`;
}

/** A third of a wall piece lies inside other parts of the same piece: the backs
 * of fittings, the ends of ribs. An unknown part stays as it is. */
export function dropHidden(
  piece: string,
  material: string,
  source: AuthoredPrimitive,
) {
  const mark = partMark(source.positions, source.indices);
  const mask = STRUCTURAL_HIDDEN[piece]?.parts.find(
    ([name, shape]) => name === material && shape === mark,
  )?.[2];
  if (!mask) return source;
  const bits = atob(mask);
  return keepTriangles(
    source,
    (t) => !((bits.charCodeAt(t >> 3) >> (t & 7)) & 1),
  );
}

// Recover connected shells across normal/UV splits without welding those
// attributes. Work on the verified source, before cuts create open surfaces.
function shells({ positions: p, indices }: AuthoredPrimitive) {
  const parent: number[] = [];
  const points = new Map<string, number>();
  for (let i = 0; i < p.length; i += 3) {
    const key = p[i] + "," + p[i + 1] + "," + p[i + 2];
    const id = points.get(key) ?? i / 3;
    points.set(key, id);
    parent.push(id);
  }
  function root(i: number) {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = root(indices[t]);
    parent[root(indices[t + 1])] = a;
    parent[root(indices[t + 2])] = a;
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < indices.length; t += 3) {
    const key = root(indices[t]);
    let group = groups.get(key);
    if (!group) groups.set(key, (group = []));
    group.push(t);
  }
  return groups.values();
}

// Blender's one- and two-segment bevels turn each little rectangular fitting
// into 44 or 108 triangles. Only refit closed boxes with all six flat caps
// intact and every vertex within a centimetre per axis of a box corner.
// Reject irregular, open, larger-radius or multi-material shells wholesale.
function boxCaps(
  { positions: p, indices }: AuthoredPrimitive,
  group: number[],
) {
  if (group.length !== 108 && group.length !== 44) return;
  const axes = [0, 1, 2];
  const ids = group.flatMap((t) => indices.slice(t, t + 3));
  const lo = axes.map((d) => Math.min(...ids.map((i) => p[i * 3 + d])));
  const hi = axes.map((d) => Math.max(...ids.map((i) => p[i * 3 + d])));
  const corners = new Map<number, number[]>();
  const points = new Map<string, number>();
  const edges = new Map<number, number>();
  for (const id of ids) {
    const v = p.slice(id * 3, id * 3 + 3);
    const corner = v.map((x, d) => (x - lo[d] < hi[d] - x ? lo[d] : hi[d]));
    if (v.some((x, d) => Math.abs(x - corner[d]) > 0.01001)) return;
    corners.set(id, corner);
    const key = v.join();
    if (!points.has(key)) points.set(key, points.size);
  }
  if (points.size !== group.length / 2 + 2) return;
  const caps = new Map<number, number[]>();
  for (const t of group) {
    const tri = indices.slice(t, t + 3);
    const pts = tri.map((i) => points.get(p.slice(i * 3, i * 3 + 3).join())!);
    for (let j = 0; j < 3; j++) {
      const a = pts[j],
        b = pts[(j + 1) % 3];
      const key = a * points.size + b;
      if (edges.has(key)) return;
      edges.set(key, b * points.size + a);
    }
    for (const d of axes) {
      const x = p[tri[0] * 3 + d];
      if ((x !== lo[d] && x !== hi[d]) || !tri.every((i) => p[i * 3 + d] === x))
        continue;
      caps.set(t, caps.get(t) ?? []);
      caps.get(t)!.push(d * 2 + Number(x === hi[d]));
    }
  }
  for (const reverse of edges.values()) if (!edges.has(reverse)) return;
  if (caps.size !== 12) return;
  for (let face = 0; face < 6; face++) {
    const pair = [...caps].filter(
      ([, faces]) => faces.length === 1 && faces[0] === face,
    );
    if (pair.length !== 2) return;
    const triangles = pair.map(([t]) =>
      indices.slice(t, t + 3).map((i) => corners.get(i)!.join()),
    );
    if (
      triangles.some((tri) => new Set(tri).size !== 3) ||
      new Set(triangles.flat()).size !== 4
    )
      return;
  }
  return { corners, caps };
}

export function reduceMicroBevels(
  source: AuthoredPrimitive,
): AuthoredPrimitive {
  const drop = new Set<number>(),
    moved = new Map<number, number[]>();
  for (const group of shells(source)) {
    const box = boxCaps(source, group);
    if (!box) continue;
    for (const t of group) if (!box.caps.has(t)) drop.add(t);
    for (const [i, corner] of box.corners) moved.set(i, corner);
  }
  if (!drop.size) return source;
  return keepTriangles(source, (t) => !drop.has(t * 3), moved);
}

function keepTriangles(
  source: AuthoredPrimitive,
  keep: (triangle: number) => boolean,
  moved?: ReadonlyMap<number, number[]>,
): AuthoredPrimitive {
  const out: AuthoredPrimitive = { positions: [], normals: [], indices: [] };
  if (source.uvs) out.uvs = [];
  if (source.uvs2) out.uvs2 = [];
  if (source.tangents) out.tangents = [];
  const remap = new Map<number, number>();
  for (let i = 0; i < source.indices.length; i++) {
    if (!keep((i - (i % 3)) / 3)) continue;
    const old = source.indices[i];
    let id = remap.get(old);
    if (id === undefined) {
      id = remap.size;
      remap.set(old, id);
      out.positions.push(
        ...(moved?.get(old) ?? source.positions.slice(old * 3, old * 3 + 3)),
      );
      out.normals.push(...source.normals.slice(old * 3, old * 3 + 3));
      out.uvs?.push(...source.uvs!.slice(old * 2, old * 2 + 2));
      out.uvs2?.push(...source.uvs2!.slice(old * 2, old * 2 + 2));
      out.tangents?.push(...source.tangents!.slice(old * 4, old * 4 + 4));
    }
    out.indices.push(id);
  }
  return out;
}
