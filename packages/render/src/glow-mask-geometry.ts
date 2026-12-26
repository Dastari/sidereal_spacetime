/** How far an edge may move. A glow mask is drawn into 512 x 512 pixels and then
 * blurred; in the overview of a deck one of them covers about 5 cm. */
export const GLOW_MASK_ERROR_M = 0.01;
interface Range {
  start: number;
  count: number;
}
type Simplifier =
  (typeof import("meshoptimizer/simplifier"))["MeshoptSimplifier"];
/** The frame around a lamp decides how much of its light is seen, so everything
 * this close to one stays exactly as it is. */
const LAMP_REACH_M = 0.05;
/** Wide enough for a point's own small cell with the reach on both sides. */
const CELL_M = 3 * LAMP_REACH_M;
/** One number for a cell; over a kilometre in each direction, exact in a double. */
const cellOf = (x: number, y: number, z: number, size = CELL_M) =>
  ((Math.floor(x / size) + 0x8000) * 0x10000 +
    (Math.floor(y / size) + 0x8000)) *
    0x10000 +
  (Math.floor(z / size) + 0x8000);

/** Adds the cells within reach of the triangles of a lamp. */
function addLampCells(
  cells: Set<number>,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
) {
  const a = [0, 0, 0],
    b = [0, 0, 0],
    c = [0, 0, 0],
    seen = new Set<number>();
  const side = (p: number[], q: number[]) =>
    Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!, p[2]! - q[2]!);
  for (let i = 0; i < indices.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      a[k] = positions[indices[i]! * 3 + k]!;
      b[k] = positions[indices[i + 1]! * 3 + k]!;
      c[k] = positions[indices[i + 2]! * 3 + k]!;
    }
    // Points on the triangle, no further apart than the reach.
    const steps = Math.ceil(
      Math.max(side(a, b), side(b, c), side(c, a)) / LAMP_REACH_M,
    );
    for (let u = 0; u <= steps; u++)
      for (let v = 0; v <= steps - u; v++) {
        const s = steps ? u / steps : 1,
          t = steps ? v / steps : 0,
          r = 1 - s - t;
        const x = a[0]! * s + b[0]! * t + c[0]! * r,
          y = a[1]! * s + b[1]! * t + c[1]! * r,
          z = a[2]! * s + b[2]! * t + c[2]! * r;
        const own = cellOf(x, y, z, LAMP_REACH_M);
        if (seen.has(own)) continue;
        seen.add(own);
        const low = (at: number) =>
            (Math.floor(at / LAMP_REACH_M) - 0.999) * LAMP_REACH_M,
          wide = 2.998 * LAMP_REACH_M;
        for (let n = 0; n < 8; n++)
          cells.add(
            cellOf(
              low(x) + (n & 1 ? wide : 0),
              low(y) + (n & 2 ? wide : 0),
              low(z) + (n & 4 ? wide : 0),
            ),
          );
      }
  }
}

type NearLamp = (x: number, y: number, z: number) => boolean;
/** The same cells as a plain grid: millions of points are looked up in it. */
function lampGrid(cells: ReadonlySet<number>): NearLamp {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity],
    split = (cell: number) => [
      Math.floor(cell / 0x100000000) - 0x8000,
      (Math.floor(cell / 0x10000) % 0x10000) - 0x8000,
      (cell % 0x10000) - 0x8000,
    ];
  for (const cell of cells)
    for (const [k, at] of split(cell).entries()) {
      low[k] = Math.min(low[k]!, at);
      high[k] = Math.max(high[k]!, at);
    }
  const [x0, y0, z0] = low as [number, number, number],
    wide = high[0]! - x0 + 1,
    tall = high[1]! - y0 + 1,
    deep = high[2]! - z0 + 1;
  // A few lamps very far apart: the grid would be mostly empty.
  if (!(wide * tall * deep < 8_000_000))
    return (x, y, z) => cells.has(cellOf(x, y, z));
  const grid = new Uint8Array(wide * tall * deep);
  for (const cell of cells) {
    const [x, y, z] = split(cell) as [number, number, number];
    grid[((x - x0) * tall + y - y0) * deep + z - z0] = 1;
  }
  return (x, y, z) => {
    const i = Math.floor(x / CELL_M) - x0,
      j = Math.floor(y / CELL_M) - y0,
      k = Math.floor(z / CELL_M) - z0;
    return (
      i >= 0 &&
      j >= 0 &&
      k >= 0 &&
      i < wide &&
      j < tall &&
      k < deep &&
      grid[(i * tall + j) * deep + k] === 1
    );
  };
}

/** A large flat panel can cover a lamp with all its corners far away. If they
 * moved, the lamp would shine through, so they stay as well. */
function keepLampCovers(
  nearLamp: NearLamp,
  xyz: Float32Array,
  part: Uint32Array,
  fixed: Uint8Array,
) {
  const reach = LAMP_REACH_M * LAMP_REACH_M;
  for (let i = 0; i < part.length; i += 3) {
    const a = part[i]!,
      b = part[i + 1]!,
      c = part[i + 2]!;
    if (fixed[a] && fixed[b] && fixed[c]) continue;
    const ax = xyz[a * 3]!,
      ay = xyz[a * 3 + 1]!,
      az = xyz[a * 3 + 2]!,
      ux = xyz[b * 3]! - ax,
      uy = xyz[b * 3 + 1]! - ay,
      uz = xyz[b * 3 + 2]! - az,
      vx = xyz[c * 3]! - ax,
      vy = xyz[c * 3 + 1]! - ay,
      vz = xyz[c * 3 + 2]! - az;
    const longest = Math.max(
      ux * ux + uy * uy + uz * uz,
      vx * vx + vy * vy + vz * vz,
      (ux - vx) ** 2 + (uy - vy) ** 2 + (uz - vz) ** 2,
    );
    // The corners were looked at already, and here they are close enough.
    if (longest <= reach) continue;
    // As for the lamps: points no further apart than the reach.
    const steps = Math.ceil(Math.sqrt(longest) / LAMP_REACH_M);
    search: for (let u = 0; u <= steps; u++)
      for (let v = 0; v <= steps - u; v++) {
        const s = u / steps,
          t = v / steps;
        if (
          !nearLamp(
            ax + ux * s + vx * t,
            ay + uy * s + vy * t,
            az + uz * s + vz * t,
          )
        )
          continue;
        fixed[a] = fixed[b] = fixed[c] = 1;
        break search;
      }
  }
}

/** Works through the ranges of one mesh.
 * The ranges keep their order and owner, so a hidden object can still be found. */
function thinMask(
  simplifier: Pick<Simplifier, "simplify" | "simplifyWithAttributes">,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  ranges: readonly Range[],
  lamps: ReadonlySet<number> = new Set(),
  error = GLOW_MASK_ERROR_M,
) {
  const nearLamp = lamps.size ? lampGrid(lamps) : undefined,
    vertices = positions.length / 3,
    /** Number of the vertex inside the range at hand, and which range that was. */
    local = new Uint32Array(vertices),
    seenIn = new Uint32Array(vertices),
    kept = new Uint32Array(vertices);
  const points: number[] = [],
    triangles: number[] = [],
    counts: number[] = [];
  for (const [n, { start, count }] of ranges.entries()) {
    const part = new Uint32Array(count * 3),
      own: number[] = [];
    for (let i = 0; i < part.length; i++) {
      const v = indices[start * 3 + i]!;
      if (seenIn[v] !== n + 1) {
        seenIn[v] = n + 1;
        local[v] = own.length;
        own.push(v);
      }
      part[i] = local[v]!;
    }
    const xyz = new Float32Array(own.length * 3);
    for (const [i, v] of own.entries())
      for (let k = 0; k < 3; k++) xyz[i * 3 + k] = positions[v * 3 + k]!;
    const fixed = new Uint8Array(own.length);
    if (nearLamp) {
      for (let i = 0; i < fixed.length; i++)
        if (nearLamp(xyz[i * 3]!, xyz[i * 3 + 1]!, xyz[i * 3 + 2]!))
          fixed[i] = 1;
      keepLampCovers(nearLamp, xyz, part, fixed);
    }
    let near = 0;
    for (const one of fixed) near += one;
    const [left] =
      !part.length || near === fixed.length
        ? [part]
        : near
          ? simplifier.simplifyWithAttributes(
              part,
              xyz,
              3,
              new Float32Array(own.length),
              1,
              [0],
              fixed,
              0,
              error,
              ["ErrorAbsolute"],
            )
          : simplifier.simplify(part, xyz, 3, 0, error, ["ErrorAbsolute"]);
    counts.push(left.length / 3);
    for (const i of left) {
      const v = own[i]!;
      if (!kept[v]) {
        points.push(
          positions[v * 3]!,
          positions[v * 3 + 1]!,
          positions[v * 3 + 2]!,
        );
        kept[v] = points.length / 3;
      }
      triangles.push(kept[v]! - 1);
    }
  }
  return { positions: points, indices: triangles, counts };
}

interface Shape {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
}
export interface MaskJob extends Shape {
  bank: number;
  lamps?: Shape[];
  ranges: Range[];
}
export interface ThinMask {
  positions: Float32Array;
  indices: Uint16Array | Uint32Array;
  counts: number[];
}

/** All masks in the same view bank share one lamp grid for this build. */
export function createMaskBuilder(tool: Simplifier) {
  const banks = new Map<number, Set<number>>();
  return ({ bank, lamps, positions, indices, ranges }: MaskJob): ThinMask => {
    if (lamps) {
      const cells = new Set<number>();
      for (const lamp of lamps)
        addLampCells(cells, lamp.positions, lamp.indices);
      banks.set(bank, cells);
    }
    const data = thinMask(tool, positions, indices, ranges, banks.get(bank));
    return {
      positions: new Float32Array(data.positions),
      indices:
        data.positions.length / 3 < 65536
          ? new Uint16Array(data.indices)
          : new Uint32Array(data.indices),
      counts: data.counts,
    };
  };
}
