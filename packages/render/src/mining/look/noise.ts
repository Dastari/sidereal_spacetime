/** Always the same number from 0 to 1 for a place in a grid. */
export function hash3(seed: number, x: number, y: number, z: number) {
  let h =
    seed ^
    Math.imul(x, 0x9e3779b1) ^
    Math.imul(y, 0x85ebca77) ^
    Math.imul(z, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
/** Soft noise in space, from -1 to 1. */
export function noise3(seed: number, x: number, y: number, z: number) {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z),
    u = ease(x - i),
    v = ease(y - j),
    w = ease(z - k),
    row = (b: number, c: number) => {
      const p = hash3(seed, i, b, c);
      return p + (hash3(seed, i + 1, b, c) - p) * u;
    },
    a = row(j, k),
    b = row(j + 1, k),
    c = row(j, k + 1),
    d = row(j + 1, k + 1),
    near = a + (b - a) * v,
    far = c + (d - c) * v;
  return 2 * (near + (far - near) * w) - 1;
}
export interface Cell {
  /** Distances to the nearest and to the second nearest middle. */
  first: number;
  second: number;
  x: number;
  y: number;
  z: number;
  /** 0..1, one for each cell. */
  id: number;
}
/** The cell of a place, when space is filled with uneven cells about 1 wide. Written into `out`. */
export function cells3(
  seed: number,
  x: number,
  y: number,
  z: number,
  out: Cell,
) {
  const i = Math.floor(x),
    j = Math.floor(y),
    k = Math.floor(z);
  let first = Infinity,
    second = Infinity,
    a = 0,
    b = 0,
    c = 0;
  for (let dz = -1; dz <= 1; dz++)
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const [cx, cy, cz] = [i + dx, j + dy, k + dz],
          px = cx + 0.1 + 0.8 * hash3(seed, cx, cy, cz),
          py = cy + 0.1 + 0.8 * hash3(seed + 1, cx, cy, cz),
          pz = cz + 0.1 + 0.8 * hash3(seed + 2, cx, cy, cz),
          d = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2;
        if (d < first) {
          second = first;
          first = d;
          [out.x, out.y, out.z] = [px, py, pz];
          [a, b, c] = [cx, cy, cz];
        } else if (d < second) second = d;
      }
  out.first = Math.sqrt(first);
  out.second = Math.sqrt(second);
  out.id = hash3(seed + 3, a, b, c);
  return out;
}
export const newCell = (): Cell => ({
  ...{ first: 0, second: 0, id: 0 },
  ...{ x: 0, y: 0, z: 0 },
});
export const clamp = (v: number, lo = 0, hi = 1) =>
  v < lo ? lo : v > hi ? hi : v;
export const smooth = (from: number, to: number, v: number) => {
  const t = clamp((v - from) / (to - from));
  return t * t * (3 - 2 * t);
};
/** The smaller of two, with a round edge `k` wide where they meet. */
export function softMin(a: number, b: number, k: number) {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
