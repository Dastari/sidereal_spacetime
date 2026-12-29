/**
 * (#3024) The places of a mesh that marks lie on, cut out of its triangles in small strips. No place is cut out twice,
 * so many hits on one spot cost no more than one, and marks on glass do not add up.
 */
/** A flat round mark in the metres of the mesh. */
export interface Disc {
  at: readonly number[];
  normal: readonly number[];
  radius: number;
  reach: number;
}
/** A corner of a strip: shares of the three corners of its triangle. */
export type Corner = readonly [number, number, number];
export interface Strip {
  /** Number of the triangle. */
  triangle: number;
  corners: readonly Corner[];
}
export interface CutOptions {
  /** Vertex normals in mesh-local space; used for the signed facing test so opposite walls are never cut. */
  normals?: ArrayLike<number>;
  /** True only for double-sided surfaces (e.g. single-quad glass with backFaceCulling=false). */
  doubleSided?: boolean;
  /** Pre-built spatial index of triangle indices for fast repeated cuts on large meshes. */
  grid?: TriGrid;
}
export interface TriGrid {
  readonly cell: number;
  readonly buckets: Map<string, number[]>;
}

const TILE_M = 1 / 16;
/** Marks lie on faces that look nearly the same way; a wall ends at its corner. */
const FACING = 0.35;
/** Minimum triangles before building a spatial grid pays off. */
const GRID_MIN_TRIS = 64;

/** Spatial hash of a mesh's triangles in mesh-local space, built once per geometry on first hit. */
export function createTriGrid(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  cell = 1,
): TriGrid | undefined {
  const triCount = (indices.length / 3) | 0;
  if (triCount < GRID_MIN_TRIS) return undefined;
  const inv = 1 / cell,
    buckets = new Map<string, number[]>();
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3,
      ax = positions[a]!,
      ay = positions[a + 1]!,
      az = positions[a + 2]!,
      bx = positions[b]!,
      by = positions[b + 1]!,
      bz = positions[b + 2]!,
      cx = positions[c]!,
      cy = positions[c + 1]!,
      cz = positions[c + 2]!,
      x0 = Math.floor(Math.min(ax, bx, cx) * inv),
      x1 = Math.floor(Math.max(ax, bx, cx) * inv),
      y0 = Math.floor(Math.min(ay, by, cy) * inv),
      y1 = Math.floor(Math.max(ay, by, cy) * inv),
      z0 = Math.floor(Math.min(az, bz, cz) * inv),
      z1 = Math.floor(Math.max(az, bz, cz) * inv);
    // Avoid blowing up memory if a single giant triangle spans huge cells.
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > 64) {
      let big = buckets.get("*");
      if (!big) buckets.set("*", (big = []));
      big.push(i);
      continue;
    }
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++)
        for (let z = z0; z <= z1; z++) {
          const key = `${x},${y},${z}`;
          let list = buckets.get(key);
          if (!list) buckets.set(key, (list = []));
          list.push(i);
        }
  }
  return { cell, buckets };
}

export function cutUnder(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  discs: readonly Disc[],
  /** Metres of the world in one of the mesh. */
  scale = 1,
  options: CutOptions = {},
): Strip[] {
  const discCount = discs.length;
  if (!discCount || indices.length < 3) return [];
  const out: Strip[] = [],
    tile = TILE_M / scale,
    over = tile * 0.01,
    { normals, doubleSided = false, grid } = options,
    boxes = new Float64Array(discCount * 6);
  let allMinX = Infinity,
    allMinY = Infinity,
    allMinZ = Infinity,
    allMaxX = -Infinity,
    allMaxY = -Infinity,
    allMaxZ = -Infinity;
  for (let d = 0; d < discCount; d++) {
    const { at, normal, radius, reach } = discs[d]!,
      nx = normal[0]!,
      ny = normal[1]!,
      nz = normal[2]!,
      hx = radius * Math.sqrt(Math.max(0, 1 - nx * nx)) + Math.abs(nx) * reach,
      hy = radius * Math.sqrt(Math.max(0, 1 - ny * ny)) + Math.abs(ny) * reach,
      hz = radius * Math.sqrt(Math.max(0, 1 - nz * nz)) + Math.abs(nz) * reach,
      x0 = at[0]! - hx,
      y0 = at[1]! - hy,
      z0 = at[2]! - hz,
      x1 = at[0]! + hx,
      y1 = at[1]! + hy,
      z1 = at[2]! + hz;
    boxes[d * 6] = x0;
    boxes[d * 6 + 1] = y0;
    boxes[d * 6 + 2] = z0;
    boxes[d * 6 + 3] = x1;
    boxes[d * 6 + 4] = y1;
    boxes[d * 6 + 5] = z1;
    if (x0 < allMinX) allMinX = x0;
    if (y0 < allMinY) allMinY = y0;
    if (z0 < allMinZ) allMinZ = z0;
    if (x1 > allMaxX) allMaxX = x1;
    if (y1 > allMaxY) allMaxY = y1;
    if (z1 > allMaxZ) allMaxZ = z1;
  }

  // Collect candidate triangle offsets: either via spatial grid (O(nearby)) or linear scan (small meshes).
  let candidates: number[] | undefined;
  if (grid) {
    const seen = new Set<number>(),
      inv = 1 / grid.cell;
    candidates = [];
    const big = grid.buckets.get("*");
    if (big)
      for (let k = 0; k < big.length; k++) {
        const tri = big[k]!;
        if (!seen.has(tri)) {
          seen.add(tri);
          candidates.push(tri);
        }
      }
    for (let d = 0; d < discCount; d++) {
      const x0 = Math.floor(boxes[d * 6]! * inv),
        y0 = Math.floor(boxes[d * 6 + 1]! * inv),
        z0 = Math.floor(boxes[d * 6 + 2]! * inv),
        x1 = Math.floor(boxes[d * 6 + 3]! * inv),
        y1 = Math.floor(boxes[d * 6 + 4]! * inv),
        z1 = Math.floor(boxes[d * 6 + 5]! * inv);
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++)
          for (let z = z0; z <= z1; z++) {
            const list = grid.buckets.get(`${x},${y},${z}`);
            if (!list) continue;
            for (let k = 0; k < list.length; k++) {
              const tri = list[k]!;
              if (!seen.has(tri)) {
                seen.add(tri);
                candidates.push(tri);
              }
            }
          }
    }
  }

  const under: Disc[] = [],
    total = candidates ? candidates.length : (indices.length / 3) | 0;
  for (let step = 0; step < total; step++) {
    const i = candidates ? candidates[step]! : step * 3,
      a = indices[i]! * 3,
      b = indices[i + 1]! * 3,
      c = indices[i + 2]! * 3,
      ax = positions[a]!,
      ay = positions[a + 1]!,
      az = positions[a + 2]!,
      bx = positions[b]!,
      by = positions[b + 1]!,
      bz = positions[b + 2]!,
      cx = positions[c]!,
      cy = positions[c + 1]!,
      cz = positions[c + 2]!;
    const minX = ax < bx ? (ax < cx ? ax : cx) : bx < cx ? bx : cx,
      maxX = ax > bx ? (ax > cx ? ax : cx) : bx > cx ? bx : cx;
    if (maxX < allMinX || minX > allMaxX) continue;
    const minY = ay < by ? (ay < cy ? ay : cy) : by < cy ? by : cy,
      maxY = ay > by ? (ay > cy ? ay : cy) : by > cy ? by : cy;
    if (maxY < allMinY || minY > allMaxY) continue;
    const minZ = az < bz ? (az < cz ? az : cz) : bz < cz ? bz : cz,
      maxZ = az > bz ? (az > cz ? az : cz) : bz > cz ? bz : cz;
    if (maxZ < allMinZ || minZ > allMaxZ) continue;

    const ux = bx - ax,
      uy = by - ay,
      uz = bz - az,
      vx = cx - ax,
      vy = cy - ay,
      vz = cz - az,
      fx = uy * vz - uz * vy,
      fy = uz * vx - ux * vz,
      fz = ux * vy - uy * vx,
      faceSize = Math.hypot(fx, fy, fz);
    if (!faceSize) continue;

    // Outward normal: prefer vertex normals (independent of CW/CCW sideOrientation), else geometric face normal.
    let nx = fx,
      ny = fy,
      nz = fz,
      nLen = faceSize;
    if (normals && c + 2 < normals.length) {
      const snx = normals[a]! + normals[b]! + normals[c]!,
        sny = normals[a + 1]! + normals[b + 1]! + normals[c + 1]!,
        snz = normals[a + 2]! + normals[b + 2]! + normals[c + 2]!,
        sLen = Math.hypot(snx, sny, snz);
      if (sLen > 1e-5) {
        nx = snx;
        ny = sny;
        nz = snz;
        nLen = sLen;
      }
    }

    under.length = 0;
    const thresh = FACING * nLen;
    for (let d = 0; d < discCount; d++) {
      if (
        maxX < boxes[d * 6]! ||
        minX > boxes[d * 6 + 3]! ||
        maxY < boxes[d * 6 + 1]! ||
        minY > boxes[d * 6 + 4]! ||
        maxZ < boxes[d * 6 + 2]! ||
        minZ > boxes[d * 6 + 5]!
      )
        continue;
      const disc = discs[d]!,
        dot =
          nx * disc.normal[0]! + ny * disc.normal[1]! + nz * disc.normal[2]!;
      if (doubleSided ? Math.abs(dot) > thresh : dot > thresh) under.push(disc);
    }
    if (!under.length) continue;

    // Tiles on the plane that the face looks out of.
    const afx = Math.abs(fx),
      afy = Math.abs(fy),
      afz = Math.abs(fz),
      out3 = afx >= afy && afx >= afz ? 0 : afy >= afz ? 1 : 2,
      s = out3 === 0 ? 1 : out3 === 1 ? 2 : 0,
      t = out3 === 0 ? 2 : out3 === 1 ? 0 : 1,
      rows = new Map<number, Set<number>>();
    for (let u = 0; u < under.length; u++) {
      const { at, normal, radius, reach } = under[u]!,
        wide = radius + reach * Math.hypot(normal[s]!, normal[t]!),
        atS = at[s]!,
        atT = at[t]!,
        rFrom = Math.floor((atT - wide) / tile),
        rTo = Math.floor((atT + wide) / tile);
      for (let row = rFrom; row <= rTo; row++) {
        const off = Math.max(0, row * tile - atT, atT - (row + 1) * tile),
          half = Math.sqrt(Math.max(0, wide * wide - off * off));
        let columns = rows.get(row);
        if (!columns) rows.set(row, (columns = new Set()));
        const cFrom = Math.floor((atS - half) / tile),
          cTo = Math.floor((atS + half) / tile);
        for (let column = cFrom; column <= cTo; column++) columns.add(column);
      }
    }
    const p0s = s === 0 ? ax : s === 1 ? ay : az,
      p0t = t === 0 ? ax : t === 1 ? ay : az,
      p1s = s === 0 ? bx : s === 1 ? by : bz,
      p1t = t === 0 ? bx : t === 1 ? by : bz,
      p2s = s === 0 ? cx : s === 1 ? cy : cz,
      p2t = t === 0 ? cx : t === 1 ? cy : cz,
      place = (q: Corner, axis: 0 | 1) =>
        axis === 0
          ? q[0] * p0s + q[1] * p1s + q[2] * p2s
          : q[0] * p0t + q[1] * p1t + q[2] * p2t;
    for (const [row, columns] of rows) {
      const sorted = [...columns].sort((p, q) => p - q);
      for (let from = 0; from < sorted.length;) {
        let to = from + 1;
        while (to < sorted.length && sorted[to] === sorted[to - 1]! + 1) to++;
        let corners: Corner[] = [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ];
        const clips: readonly (readonly [0 | 1, number, number])[] = [
          [0, -1, sorted[from]! * tile - over],
          [0, 1, (sorted[to - 1]! + 1) * tile + over],
          [1, -1, row * tile - over],
          [1, 1, (row + 1) * tile + over],
        ];
        for (let cl = 0; cl < 4; cl++) {
          const [axis, sign, end] = clips[cl]!,
            before = corners;
          corners = [];
          for (let k = 0; k < before.length; k++) {
            const p = before[k]!,
              q = before[(k + 1) % before.length]!,
              dp = sign * (end - place(p, axis)),
              dq = sign * (end - place(q, axis));
            if (dp >= 0) corners.push(p);
            if (dp * dq < 0) {
              const w = dp / (dp - dq);
              corners.push([
                p[0] + (q[0] - p[0]) * w,
                p[1] + (q[1] - p[1]) * w,
                p[2] + (q[2] - p[2]) * w,
              ]);
            }
          }
          if (corners.length < 3) break;
        }
        if (corners.length > 2) out.push({ triangle: i / 3, corners });
        from = to;
      }
    }
  }
  return out;
}
