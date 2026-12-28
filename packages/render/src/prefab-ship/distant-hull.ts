import type { SurfacePattern } from "@sidereal/content/ship-themes";
import { farShape, type Solid } from "./far-shape";

/** Bake the static, opaque part of a public exterior in ship space (Y up).
 * Preserve paint at a finer resolution than the solid envelope. Three axis
 * projections supply both depth extrema and six directional colour tiles.
 * No camera, illumination, player state or deck geometry enters the bake. */
export type HullSurface = {
  positions: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  /** A two-colour pattern and its marks on the vertices (`patternAt`). */
  paintwork?: { pattern: SurfacePattern; marks: Float32Array };
  /** Wanted also when it has no fewer triangles than the ship: it brings the paint along. */
  always?: boolean;
  /** Wanted also for a ship of a few dozen points: with all that stands on the hull, and no more triangles than this. */
  far?: { also: readonly Solid[]; budget: number };
};
/** Flight paint already shares a ship-local frame. Concatenate on the worker
 * so turns and camera motion never enter the bake or stall on a vertex walk. */
export type PaintBatch = {
  positions: ArrayLike<number>;
  colors: ArrayLike<number>;
  indices: ArrayLike<number>;
};
export function joinPaint(parts: PaintBatch[]): HullSurface {
  const count = parts.reduce((n, p) => n + p.positions.length / 3, 0);
  const positions = new Float32Array(count * 3),
    colors = new Float32Array(count * 4);
  const indices = new Uint32Array(
    parts.reduce((n, p) => n + p.indices.length, 0),
  );
  let vertex = 0,
    offset = 0;
  for (const part of parts) {
    positions.set(part.positions, vertex * 3);
    colors.set(part.colors, vertex * 4);
    for (let i = 0; i < part.indices.length; i++)
      indices[offset++] = vertex + part.indices[i];
    vertex += part.positions.length / 3;
  }
  return { positions, colors, indices };
}
const CELLS = 96;
const SAMPLES = 3;
const SIZE = CELLS * SAMPLES;
const PAD = 4;
const TILE = SIZE + 2 * PAD;
const WIDTH = 3 * TILE;
const HEIGHT = 2 * TILE;
const axes = [
  [1, 2],
  [2, 0],
  [0, 1],
] as const;
const encode = (c: number) =>
  Math.round(255 * Math.pow(Math.max(0, Math.min(1, c)), 1 / 2.2));

/** The square of a painted plate at a point of a triangle, or nothing on plain paint. */
function squareAt(
  { pattern, marks }: NonNullable<HullSurface["paintwork"]>,
  a: number,
  b: number,
  c: number,
  w: number,
  t: number,
  s: number,
) {
  // Same three-float stride as positions. Reuse the triangle offsets for every sample.
  const rows = marks[a + 2];
  if (!rows || marks[b + 2] !== rows || marks[c + 2] !== rows) return;
  const up = w * marks[a + 1] + t * marks[b + 1] + s * marks[c + 1];
  if (up < 0 || up > rows) return;
  const across = w * marks[a] + t * marks[b] + s * marks[c];
  return (Math.floor(across) + Math.floor(up)) % 2 ? pattern.a : pattern.b;
}

export function bakeHull({
  positions: p,
  colors,
  indices,
  paintwork,
  always,
  far: small,
}: HullSurface) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i++) {
    const axis = i % 3;
    lo[axis] = Math.min(lo[axis], p[i]);
    hi[axis] = Math.max(hi[axis], p[i]);
  }
  const scale = hi.map((value, k) => (value - lo[k]) / SIZE);
  if (!scale.every((n) => n > 0 && Number.isFinite(n))) return;
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  const top = new Float32Array(CELLS * CELLS).fill(-Infinity);
  const base = new Float32Array(top.length).fill(Infinity);
  const grid = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++)
    grid[i] = (p[i] - lo[i % 3]) / scale[i % 3] - 0.5;
  // Each projection consumes its depths before the next one starts.
  const near = new Float32Array(SIZE * SIZE);
  const far = new Float32Array(near.length);
  for (let d = 0; d < 3; d++) {
    const [u, v] = axes[d];
    near.fill(-Infinity);
    far.fill(Infinity);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      const x = grid[a + u],
        y = grid[a + v],
        bx = grid[b + u] - x,
        by = grid[b + v] - y,
        cx = grid[c + u] - x,
        cy = grid[c + v] - y;
      const det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-6) continue;
      const startX = Math.max(0, Math.ceil(x + Math.min(0, bx, cx))),
        stopX = Math.min(SIZE - 1, Math.floor(x + Math.max(0, bx, cx)));
      const startY = Math.max(0, Math.ceil(y + Math.min(0, by, cy))),
        stopY = Math.min(SIZE - 1, Math.floor(y + Math.max(0, by, cy)));
      for (let j = startY; j <= stopY; j++)
        for (let k = startX; k <= stopX; k++) {
          const t = ((k - x) * cy - (j - y) * cx) / det,
            s = ((j - y) * bx - (k - x) * by) / det,
            w = 1 - t - s;
          if (t < -1e-6 || s < -1e-6 || w < -1e-6) continue;
          const z = w * p[a + d] + t * p[b + d] + s * p[c + d],
            h = j * SIZE + k;
          if (z <= near[h] && z >= far[h]) continue;
          const front = z > near[h],
            back = z < far[h];
          if (front) near[h] = z;
          if (back) far[h] = z;
          const offset = 4 * ((j + PAD) * WIDTH + d * TILE + k + PAD);
          const square = paintwork && squareAt(paintwork, a, b, c, w, t, s);
          for (let channel = 0; channel < 3; channel++) {
            const value = encode(
              square?.[channel] ??
                w * colors[indices[i] * 4 + channel] +
                  t * colors[indices[i + 1] * 4 + channel] +
                  s * colors[indices[i + 2] * 4 + channel],
            );
            if (front) pixels[offset + channel] = value;
            if (back) pixels[offset + 4 * TILE * WIDTH + channel] = value;
          }
        }
    }
    // Extend paint over the silhouette so filtering and quantised edges
    // never sample a transparent black border. Keep actual empty cells empty.
    for (let j = 0; j < SIZE; j++)
      for (let k = 0; k < SIZE; k++) {
        const h = j * SIZE + k;
        if (!Number.isFinite(near[h])) continue;
        if (d === 1) {
          const cell =
            Math.floor(j / SAMPLES) + Math.floor(k / SAMPLES) * CELLS;
          top[cell] = Math.max(top[cell], near[h]);
          base[cell] = Math.min(base[cell], far[h]);
        }
        const offset = 4 * ((j + PAD) * WIDTH + d * TILE + k + PAD) + 3;
        pixels[offset] = pixels[offset + 4 * TILE * WIDTH] = 255;
      }
  }
  const neighbours = [-4, 4, -WIDTH * 4, WIDTH * 4];
  for (let pass = 1; pass <= PAD; pass++) {
    for (let i = WIDTH + 1; i < WIDTH * (HEIGHT - 1) - 1; i++) {
      const o = i * 4;
      if (pixels[o + 3]) continue;
      for (let j = 0; j < neighbours.length; j++) {
        const n = o + neighbours[j];
        if (pixels[n + 3] <= 255 - pass) continue;
        pixels[o] = pixels[n];
        pixels[o + 1] = pixels[n + 1];
        pixels[o + 2] = pixels[n + 2];
        pixels[o + 3] = 255 - pass;
        break;
      }
    }
  }
  if (small) spread(pixels);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const positions: number[] = [],
    normals: number[] = [],
    uvs: number[] = [],
    triangles: number[] = [];
  function face(
    d: number,
    sign: number,
    z: number,
    u0: number,
    v0: number,
    u1: number,
    v1: number,
  ) {
    if (u0 >= u1 || v0 >= v1) return;
    const first = positions.length / 3;
    const [u, v] = axes[d];
    for (let i = 0; i < 4; i++) {
      const x = i === 1 || i === 2 ? u1 : u0,
        y = i >= 2 ? v1 : v0;
      const point = [0, 0, 0];
      point[d] = z;
      point[u] = x;
      point[v] = y;
      positions.push(point[0], point[1], point[2]);
      normals.push(d === 0 ? sign : 0, d === 1 ? sign : 0, d === 2 ? sign : 0);
      uvs.push(
        (d * TILE + PAD + (x - lo[u]) / scale[u]) / WIDTH,
        ((sign < 0 ? TILE : 0) + PAD + (y - lo[v]) / scale[v]) / HEIGHT,
      );
    }
    if (sign > 0)
      triangles.push(first, first + 1, first + 2, first, first + 2, first + 3);
    else
      triangles.push(first, first + 2, first + 1, first, first + 3, first + 2);
  }
  const X = (i: number) => lo[0] + i * SAMPLES * scale[0],
    Z = (j: number) => lo[2] + j * SAMPLES * scale[2];
  const quantum = (hi[1] - lo[1]) / 32;
  const snap = (n: number) =>
    lo[1] + Math.round((n - lo[1]) / quantum) * quantum;
  for (let i = 0; i < top.length; i++)
    if (Number.isFinite(top[i])) {
      base[i] = snap(base[i]);
      top[i] = Math.max(snap(top[i]), base[i] + quantum);
    }
  // Merge equal-height rectangles; emit only exposed wall intervals.
  const used = new Uint8Array(top.length);
  for (const heights of [top, base]) {
    used.fill(0);
    for (let j = 0; j < CELLS; j++)
      for (let i = 0; i < CELLS; i++) {
        const start = j * CELLS + i,
          h = heights[start];
        if (used[start] || !Number.isFinite(h)) continue;
        const same = (at: number) => !used[at] && heights[at] === h;
        let x = i + 1,
          y = j + 1;
        while (x < CELLS && same(start + x - i)) x++;
        outer: while (y < CELLS) {
          for (let a = i; a < x; a++) if (!same(y * CELLS + a)) break outer;
          y++;
        }
        for (let b = j; b < y; b++) used.fill(1, b * CELLS + i, b * CELLS + x);
        face(1, heights === top ? 1 : -1, h, Z(j), X(i), Z(y), X(x));
      }
  }
  for (let j = 0; j < CELLS; j++)
    for (let i = 0; i < CELLS; i++) {
      const here = j * CELLS + i;
      if (!Number.isFinite(top[here])) continue;
      for (const sign of [-1, 1])
        for (const d of [0, 2]) {
          const next = (d === 0 ? i : j) + sign;
          const other = here + sign * (d === 0 ? 1 : CELLS);
          const side = (a: number, b: number) => {
            if (d === 0)
              face(0, sign, X(sign > 0 ? i + 1 : i), a, Z(j), b, Z(j + 1));
            else face(2, sign, Z(sign > 0 ? j + 1 : j), X(i), a, X(i + 1), b);
          };
          if (
            next < 0 ||
            next >= CELLS ||
            base[other] >= top[here] ||
            top[other] <= base[here]
          )
            side(base[here], top[here]);
          else {
            side(base[here], base[other]);
            side(top[other], top[here]);
          }
        }
    }
  if (!triangles.length || (!always && triangles.length >= indices.length))
    return;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(triangles),
    pixels,
    lo,
    scale,
    width: WIDTH,
    height: HEIGHT,
    far:
      small &&
      farShape([{ positions: p, indices }, ...small.also], small.budget),
  };
}
/** Paint for all of each tile: a gun or a wing tip may stand out over the hull that is painted. */
function spread(pixels: Uint8Array) {
  for (let tile = 0; tile < 6; tile++) {
    const first = Math.floor(tile / 3) * TILE * WIDTH + (tile % 3) * TILE;
    // Once from the first corner and once from the last, each point from one that it has just passed.
    for (const way of [1, -1])
      for (let n = 0; n < TILE * TILE; n++) {
        const i = way > 0 ? n : TILE * TILE - 1 - n,
          at = 4 * (first + Math.floor(i / TILE) * WIDTH + (i % TILE));
        if (pixels[at + 3]) continue;
        const previous = at - 4 * way;
        const row = at - 4 * way * WIDTH;
        if (n % TILE && pixels[previous + 3])
          pixels.copyWithin(at, previous, previous + 4);
        else if (n >= TILE && pixels[row + 3])
          pixels.copyWithin(at, row, row + 4);
      }
  }
}
/** Project the same paint onto the low-cost proxy when this exterior has
 * been seen up close. Coordinates and normal are in the common ship frame. */
export function projectedPaint(
  data: BakedHull,
  point: readonly number[],
  normal: readonly number[],
  out: Float32Array,
  offset: number,
) {
  let d = 0;
  for (let i = 1; i < 3; i++)
    if (Math.abs(normal[i]) > Math.abs(normal[d])) d = i;
  const [u, v] = axes[d];
  const coord = (axis: number) =>
    PAD +
    Math.min(
      SIZE,
      Math.max(0, (point[axis] - data.lo[axis]) / data.scale[axis]),
    );
  out[offset] = (d * TILE + coord(u)) / WIDTH;
  out[offset + 1] = ((normal[d] < 0 ? TILE : 0) + coord(v)) / HEIGHT;
}
export type BakedHull = NonNullable<ReturnType<typeof bakeHull>>;
