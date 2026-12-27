/** The shape of a ship that is a few dozen points long on screen: flat slabs, one on the other, each with the
 * outline that the real hull has at that height. Slanted edges stay slanted and thin ends stay on, which a
 * plan of plain blocks loses. Worked out in the ship's own frame (Y up), away from the main thread. */
export interface Solid {
  readonly positions: ArrayLike<number>;
  readonly indices: ArrayLike<number>;
  /** From the frame of the part to that of the ship, as Babylon keeps it. */
  readonly at?: ArrayLike<number>;
}
export interface FarShape {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
}
/** Points of the picture from the middle of the ship to its edge, where the finer shape takes over. */
const SWITCH_PX = 32;
/** How far an edge may be off there, in points, and how many slabs: the truest of all pairs within the budget is taken. */
const OFF_PX = [0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.6, 2];
const SLABS = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12];
const CELLS = 256;
const BINS = 64;

type Point = readonly [x: number, y: number];

/** Highest and lowest point over each cell of the plan. */
function heights(solids: readonly Solid[]) {
  const moved = solids.map(({ positions: p, at }) => {
      if (!at) return p;
      const out = new Float32Array(p.length);
      for (let i = 0; i < p.length; i += 3)
        for (let k = 0; k < 3; k++)
          out[i + k] =
            p[i]! * at[k]! +
            p[i + 1]! * at[4 + k]! +
            p[i + 2]! * at[8 + k]! +
            at[12 + k]!;
      return out;
    }),
    lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (const p of moved)
    for (let i = 0; i < p.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3]!, p[i]!);
      hi[i % 3] = Math.max(hi[i % 3]!, p[i]!);
    }
  const step = Math.max(hi[0]! - lo[0]!, hi[2]! - lo[2]!) / CELLS;
  if (!(step > 0) || !Number.isFinite(step) || !(hi[1]! > lo[1]!)) return;
  const top = new Float32Array(CELLS * CELLS).fill(-Infinity),
    base = new Float32Array(CELLS * CELLS).fill(Infinity);
  solids.forEach(({ indices }, n) => {
    const p = moved[n]!,
      X = (i: number) => (p[i]! - lo[0]!) / step - 0.5,
      Y = (i: number) => (p[i + 2]! - lo[2]!) / step - 0.5;
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = [
          3 * indices[i]!,
          3 * indices[i + 1]!,
          3 * indices[i + 2]!,
        ],
        x = X(a),
        y = Y(a),
        [bx, by, cx, cy] = [X(b) - x, Y(b) - y, X(c) - x, Y(c) - y],
        det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-6) continue;
      const left = Math.max(0, Math.ceil(x + Math.min(0, bx, cx))),
        right = Math.min(CELLS - 1, Math.floor(x + Math.max(0, bx, cx))),
        last = Math.min(CELLS - 1, Math.floor(y + Math.max(0, by, cy)));
      for (
        let j = Math.max(0, Math.ceil(y + Math.min(0, by, cy)));
        j <= last;
        j++
      )
        for (let k = left; k <= right; k++) {
          const t = ((k - x) * cy - (j - y) * cx) / det,
            s = ((j - y) * bx - (k - x) * by) / det;
          if (t < -1e-6 || s < -1e-6 || t + s > 1 + 1e-6) continue;
          const h = (1 - t - s) * p[a + 1]! + t * p[b + 1]! + s * p[c + 1]!,
            cell = j * CELLS + k;
          if (h > top[cell]!) top[cell] = h;
          if (h < base[cell]!) base[cell] = h;
        }
    }
  });
  return { top, base, lo, hi, step };
}

/** Where to cut: the heights that most of the roofs and bellies lie at. Lowest and highest are always among them. */
function cuts(counts: Float64Array, slabs: number) {
  const n = counts.length,
    /** What it costs to move all between two cuts to the nearer one. */
    between = (a: number, b: number) => {
      let sum = 0;
      for (let i = a + 1; i < b; i++)
        sum += counts[i]! * Math.min(i - a, b - i) ** 2;
      return sum;
    },
    cost = Array.from({ length: n }, (_, a) =>
      Array.from({ length: n }, (_, b) => (b > a ? between(a, b) : 0)),
    );
  let best = cost[0]!.slice();
  const from: number[][] = [];
  for (let s = 1; s < slabs; s++) {
    const next = best.map(() => Infinity),
      way = new Array<number>(n).fill(0);
    for (let b = s; b < n; b++)
      for (let a = s - 1; a < b; a++) {
        const sum = best[a]! + cost[a]![b]!;
        if (sum < next[b]!) [next[b], way[b]] = [sum, a];
      }
    from.push(way);
    best = next;
  }
  const out = [n - 1];
  for (const way of from.reverse()) out.unshift(way[out[0]!]!);
  return [0, ...out];
}

/** The outlines of a mask, inside on the left; holes run the other way round. */
function outlines(mask: Uint8Array): Point[][] {
  const wide = CELLS + 1,
    on = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < CELLS && y < CELLS && !!mask[y * CELLS + x],
    /** By where an edge starts: the directions it goes, 0 to 3 as right, up, left, down. */
    edges = new Map<number, number[]>(),
    add = (x: number, y: number, way: number) => {
      const key = y * wide + x,
        list = edges.get(key);
      if (list) list.push(way);
      else edges.set(key, [way]);
    };
  for (let y = 0; y < CELLS; y++)
    for (let x = 0; x < CELLS; x++) {
      if (!on(x, y)) continue;
      if (!on(x, y - 1)) add(x, y, 0);
      if (!on(x + 1, y)) add(x + 1, y, 1);
      if (!on(x, y + 1)) add(x + 1, y + 1, 2);
      if (!on(x - 1, y)) add(x, y + 1, 3);
    }
  const loops: Point[][] = [];
  for (const [start, ways] of edges)
    while (ways.length) {
      const loop: Point[] = [];
      let key = start,
        way = -1;
      do {
        const list = edges.get(key)!,
          // Where two corners touch, turn left: they stay two shapes.
          next =
            way < 0
              ? list[0]!
              : ([1, 0, 3]
                  .map((t) => (way + t) % 4)
                  .find((w) => list.includes(w)) ?? list[0]!);
        list.splice(list.indexOf(next), 1);
        const x = key % wide,
          y = (key - x) / wide;
        if (next !== way) loop.push([x, y]);
        way = next;
        key += [1, wide, -1, -wide][next]!;
      } while (key !== start);
      loops.push(loop);
    }
  return loops;
}
const area = (loop: readonly Point[]) =>
  loop.reduce((sum, [x, y], i) => {
    const [a, b] = loop[(i + 1) % loop.length]!;
    return sum + (x * b - a * y) / 2;
  }, 0);

/** Fewer corners, none of the old ones further than `off` from the new line. */
function fewer(loop: readonly Point[], off: number): Point[] {
  const away = ([x, y]: Point, [a, b]: Point, [c, d]: Point) => {
      const [u, v] = [c - a, d - b],
        long = u * u + v * v,
        t = long
          ? Math.max(0, Math.min(1, ((x - a) * u + (y - b) * v) / long))
          : 0;
      return Math.hypot(x - a - t * u, y - b - t * v);
    },
    furthest = (from: number, to: number) => {
      let far = 0,
        at = -1;
      for (let i = from + 1; i < to; i++) {
        const d = away(
          loop[i % loop.length]!,
          loop[from]!,
          loop[to % loop.length]!,
        );
        if (d > far) [far, at] = [d, i];
      }
      return { far, at };
    },
    part = (from: number, to: number): Point[] => {
      const { far, at } = furthest(from, to);
      return far > off ? [...part(from, at), ...part(at, to)] : [loop[from]!];
    };
  // Start at a corner that surely stays.
  let first = 0;
  for (let i = 1; i < loop.length; i++)
    if (loop[i]![0] + loop[i]![1] < loop[first]![0] + loop[first]![1])
      first = i;
  loop = [...loop.slice(first), ...loop.slice(0, first)];
  const { at } = furthest(0, loop.length);
  return at < 0 ? [] : [...part(0, at), ...part(at, loop.length)];
}

const cross = ([a, b]: Point, [c, d]: Point, [e, f]: Point) =>
  (c - a) * (f - b) - (d - b) * (e - a);
function inside([x, y]: Point, loop: readonly Point[]) {
  let is = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = loop[i]!,
      [c, d] = loop[j]!;
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) is = !is;
  }
  return is;
}
/** Triangles of a shape with holes, by cutting off its ears. */
function triangulate(outer: readonly Point[], holes: readonly Point[][]) {
  const crosses = (a: Point, b: Point, c: Point, d: Point) =>
    cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
  let ring = [...outer];
  const waiting = [...holes].sort(
    (a, b) => Math.max(...b.map(([x]) => x)) - Math.max(...a.map(([x]) => x)),
  );
  // Each hole is joined to the outline by the shortest cut that crosses nothing.
  for (const [n, hole] of waiting.entries()) {
    const others = [ring, ...waiting.slice(n)],
      free = (a: Point, b: Point) =>
        others.every((loop) =>
          loop.every((c, i) => !crosses(a, b, c, loop[(i + 1) % loop.length]!)),
        );
    let best: [far: number, i: number, k: number] | undefined;
    ring.forEach((a, i) =>
      hole.forEach((b, k) => {
        const far = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if ((!best || far < best[0]) && free(a, b)) best = [far, i, k];
      }),
    );
    if (!best) continue;
    const [, i, k] = best;
    ring = [
      ...ring.slice(0, i + 1),
      ...hole.slice(k),
      ...hole.slice(0, k + 1),
      ...ring.slice(i),
    ];
  }
  const out: Point[] = [];
  while (ring.length > 3) {
    let ear = -1,
      best = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length]!,
        b = ring[i]!,
        c = ring[(i + 1) % ring.length]!,
        turn = cross(a, b, c);
      if (turn <= 0) {
        // Nothing left of it: take the corner out.
        if (turn === 0) {
          ear = i;
          best = Infinity;
          break;
        }
        continue;
      }
      if (
        ring.some(
          (p) =>
            p !== a &&
            p !== b &&
            p !== c &&
            cross(a, b, p) >= 0 &&
            cross(b, c, p) >= 0 &&
            cross(c, a, p) >= 0 &&
            !(p[0] === a[0] && p[1] === a[1]) &&
            !(p[0] === b[0] && p[1] === b[1]) &&
            !(p[0] === c[0] && p[1] === c[1]),
        )
      )
        continue;
      // The roundest ear first: no long splinters.
      const long = Math.max(
          Math.hypot(a[0] - b[0], a[1] - b[1]),
          Math.hypot(b[0] - c[0], b[1] - c[1]),
          Math.hypot(c[0] - a[0], c[1] - a[1]),
        ),
        round = turn / (long * long);
      if (round > best) [ear, best] = [i, round];
    }
    if (ear < 0) break;
    if (best !== Infinity)
      out.push(
        ring[(ear + ring.length - 1) % ring.length]!,
        ring[ear]!,
        ring[(ear + 1) % ring.length]!,
      );
    ring.splice(ear, 1);
  }
  if (ring.length === 3 && cross(ring[0]!, ring[1]!, ring[2]!) > 0)
    out.push(...ring);
  return out;
}

/** `budget`: the most triangles it may have. Nothing when the ship has no extent. */
export function farShape(
  solids: readonly Solid[],
  budget: number,
): FarShape | undefined {
  const plan = heights(solids);
  if (!plan) return;
  const { top, base, lo, hi, step } = plan,
    radius = Math.hypot(
      Math.max(Math.abs(lo[0]!), Math.abs(hi[0]!)),
      Math.max(Math.abs(lo[2]!), Math.abs(hi[2]!)),
    ),
    /** Metres of a point of the picture where the finer shape takes over. */
    point = radius / SWITCH_PX,
    high = hi[1]! - lo[1]!,
    bin = (h: number) => Math.round(((h - lo[1]!) / high) * (BINS - 1)),
    counts = new Float64Array(BINS);
  for (let i = 0; i < top.length; i++)
    if (top[i]! > -Infinity) {
      counts[bin(top[i]!)]!++;
      counts[bin(base[i]!)]!++;
    }
  // A small part that stands high or low counts too, or it would drag a whole roof along.
  const least = counts.reduce((n, c) => n + c, 0) / BINS / 4;
  for (let b = 0; b < BINS; b++) if (counts[b]) counts[b] = counts[b]! + least;
  const height = (level: number) => lo[1]! + (level / (BINS - 1)) * high,
    /** Less than a point of the picture. */
    small = (point / step) ** 2;
  /** The slabs between these heights, each with all of its outlines. */
  function slabsOf(levels: readonly number[]) {
    const nearest = new Int32Array(BINS);
    for (let b = 0; b < BINS; b++)
      for (let l = 1; l < levels.length; l++)
        if (Math.abs(levels[l]! - b) < Math.abs(levels[nearest[b]!]! - b))
          nearest[b] = l;
    const masks = levels.slice(1).map(() => new Uint8Array(top.length));
    for (let i = 0; i < top.length; i++) {
      if (!(top[i]! > -Infinity)) continue;
      const to = Math.max(nearest[bin(top[i]!)]!, 1);
      for (let l = Math.min(nearest[bin(base[i]!)]!, to - 1); l < to; l++)
        masks[l]![i] = 1;
    }
    /** Something of `a` is not covered by `b`. */
    const open = (a: Uint8Array, b: Uint8Array | undefined) => {
      let n = 0;
      for (let i = 0; i < a.length; i++) if (a[i] && !b?.[i]) n++;
      return n > small;
    };
    return masks.map((mask, l) => ({
      low: height(levels[l]!),
      up: height(levels[l + 1]!),
      roof: open(mask, masks[l + 1]),
      belly: open(mask, masks[l - 1]),
      loops: outlines(mask).filter((loop) => Math.abs(area(loop)) > small),
    }));
  }
  /** The same with fewer corners, and how many triangles that makes. */
  function drawn(slabs: ReturnType<typeof slabsOf>, off: number) {
    let triangles = 0;
    const out = slabs.map(({ loops, ...slab }) => {
      const kept = loops
          .map((loop) => ({
            loop: fewer(loop, off / step),
            hole: area(loop) < 0,
          }))
          .filter(({ loop }) => loop.length > 2 && area(loop) !== 0),
        shapes = kept
          .filter(({ hole }) => !hole)
          .map(({ loop }) => ({ loop, holes: [] as Point[][] }))
          .sort((a, b) => area(a.loop) - area(b.loop));
      for (const { loop, hole } of kept)
        if (hole)
          shapes.find((s) => inside(loop[0]!, s.loop))?.holes.push(loop);
      const flats = Number(slab.roof) + Number(slab.belly);
      for (const { loop, holes } of shapes) {
        const corners = holes.reduce((n, h) => n + h.length, loop.length);
        triangles += 2 * corners + flats * (corners + 2 * holes.length - 2);
      }
      return { ...slab, shapes };
    });
    return { slabs: out, triangles };
  }
  const tries = SLABS.flatMap((slabs) => {
    const levels = cuts(counts, slabs);
    let far = 0;
    counts.forEach((n, b) => {
      if (n)
        far = Math.max(far, Math.min(...levels.map((l) => Math.abs(l - b))));
    });
    const wrong = 0.7 * (far / (BINS - 1)) * (high / point);
    let made: ReturnType<typeof slabsOf> | undefined;
    return OFF_PX.map((off) => ({
      wrong: off + wrong,
      get: () => drawn((made ??= slabsOf(levels)), off * point),
    }));
  }).sort((a, b) => a.wrong - b.wrong);
  for (const { get } of tries) {
    const { slabs, triangles } = get();
    if (triangles <= budget) return solid(slabs);
  }
  return;

  function solid(slabs: ReturnType<typeof drawn>["slabs"]): FarShape {
    const positions: number[] = [],
      normals: number[] = [],
      indices: number[] = [],
      corner = ([x, y]: Point, h: number, n: readonly number[]) => {
        positions.push(lo[0]! + x * step, h, lo[2]! + y * step);
        normals.push(...n);
      };
    for (const { low, up, roof, belly, shapes } of slabs)
      for (const { loop, holes } of shapes) {
        const flat = roof || belly ? triangulate(loop, holes) : [];
        for (const [shown, h, n] of [
          [roof, up, [0, 1, 0]],
          [belly, low, [0, -1, 0]],
        ] as const) {
          if (!shown) continue;
          for (let i = 0; i < flat.length; i += 3) {
            const first = positions.length / 3,
              t = [flat[i]!, flat[i + 1]!, flat[i + 2]!];
            // The plan has Z to the left of X: seen from above it turns the other way.
            if (n[1] > 0) t.reverse();
            for (const p of t) corner(p, h, n);
            indices.push(first, first + 1, first + 2);
          }
        }
        for (const ring of [loop, ...holes])
          ring.forEach((a, i) => {
            const b = ring[(i + 1) % ring.length]!,
              long = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (!long) return;
            const n = [(b[1] - a[1]) / long, 0, (a[0] - b[0]) / long],
              first = positions.length / 3;
            corner(a, low, n);
            corner(a, up, n);
            corner(b, up, n);
            corner(b, low, n);
            indices.push(
              ...[first, first + 1, first + 2],
              ...[first, first + 2, first + 3],
            );
          });
      }
    return {
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      indices: new Uint32Array(indices),
    };
  }
}
