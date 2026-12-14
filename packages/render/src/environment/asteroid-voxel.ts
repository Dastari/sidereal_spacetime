// Coordinates are normalized to the contact radius in the game's XY plane.
// A missing cell is a through-cut. Height is relief only, never collision data.
export interface AsteroidCut {
  x: number;
  y: number;
  radius: number;
}
export type AsteroidMineral = "none" | "iron" | "ice" | "copper";
export interface AsteroidRecipe {
  seed: number;
  resolution: number;
  mineral?: AsteroidMineral;
  cuts?: readonly AsteroidCut[];
}
export const MAX_ASTEROID_CUTS = 32;
type RGB = readonly [number, number, number];
const seams: Record<Exclude<AsteroidMineral, "none">, RGB> = {
  iron: [1, 0.57, 0.23],
  ice: [0.27, 0.94, 1],
  copper: [0.16, 0.88, 0.64],
};
function hash(seed: number, x: number, y: number) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function noise(seed: number, x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  const u = x - i,
    v = y - j;
  const a = u * u * (3 - 2 * u),
    b = v * v * (3 - 2 * v);
  const row = (r: number) =>
    hash(seed, i, r) * (1 - a) + hash(seed, i + 1, r) * a;
  return (1 - b) * row(j) + b * row(j + 1) - 0.5;
}

/** One indexed mesh. Only emit the uncovered spans on each side of a column.
 * An ore band can split an exposed side into at most three coplanar runs. */
export function buildAsteroid({
  seed,
  resolution: n,
  mineral = "none",
  cuts = [],
}: AsteroidRecipe) {
  if (
    !Number.isInteger(n) ||
    n < 6 ||
    n > 64 ||
    cuts.length > MAX_ASTEROID_CUTS
  )
    throw new RangeError("Asteroid preview exceeds the mesh budget");
  const unit = 2 / n;
  const low = new Int16Array(n * n),
    high = new Int16Array(n * n);
  const ore = new Uint8Array(n * n),
    removed = new Uint8Array(n * n);
  const phase = hash(seed, 1, 2) * Math.PI * 2,
    c = Math.cos(phase),
    s = Math.sin(phase);
  const flatten = 1.02 + hash(seed, 9, 4) * 0.39;
  const hue = hash(seed, 3, 8);
  const rock: RGB = [0.44 + hue * 0.11, 0.45 + hue * 0.026, 0.57 - hue * 0.13];
  const craters = Array.from({ length: 6 }, (_, i) => {
    const angle = hash(seed, i, 12) * Math.PI * 2,
      d = hash(seed, i, 13) * 0.69;
    return {
      x: d * Math.cos(angle),
      y: d * Math.sin(angle),
      r: 0.075 + hash(seed, i, 14) * 0.18,
    };
  });
  let columns = 0,
    excavated = 0,
    deposits = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * unit - 1,
        y = (j + 0.5) * unit - 1,
        k = j * n + i;
      if (Math.hypot(Math.abs(x) + unit / 2, Math.abs(y) + unit / 2) > 1.000001)
        continue;
      const u = x * c - y * s,
        v = (y * c + x * s) * flatten;
      const hills = noise(seed, 2.7 * u, 2.7 * v),
        grit = noise(seed + 1, 8 * x, 8 * y);
      const contour =
        0.88 +
        0.23 * hills +
        0.085 * grit +
        0.075 * Math.cos(3 * Math.atan2(v, u) + phase);
      const depth = contour * contour - u * u - v * v;
      if (depth <= 0) continue;
      if (cuts.some((cut) => Math.hypot(x - cut.x, y - cut.y) <= cut.radius)) {
        removed[k] = 1;
        excavated++;
      }
      // Roll off the outer shell before grid clipping so no sheer wall
      // forms along the edge of the XY contact circle.
      const h = 0.74 * Math.sqrt(Math.min(depth, 1 - x * x - y * y));
      let top = h + 0.18 * grit + 0.12 * hills;
      for (const crater of craters) {
        const d = Math.hypot(x - crater.x, y - crater.y) / crater.r;
        if (d < 1.24)
          top +=
            crater.r *
            (0.21 * Math.max(0, 1 - Math.abs(d - 1) * 4) -
              0.95 * Math.max(0, 1 - d * d));
      }
      high[k] = Math.max(1, Math.round(top / unit));
      low[k] = -Math.max(
        1,
        Math.round((h + 0.2 * noise(seed + 2, 5 * x, 5 * y)) / unit),
      );
      // Keep the intact rim until after erosion. A fresh cut must not
      // change the height or ore content of surviving columns.
      if (removed[k]) continue;
      columns++;
      if (mineral !== "none") {
        const distance =
          v +
          0.23 * Math.sin(4.7 * u + phase) +
          0.25 * noise(seed + 3, 4 * u, 4 * v);
        const branch = distance - 0.49 * Math.sin(2.95 * u - 0.3);
        if (
          Math.abs(distance) < 0.092 + 0.08 * grit ||
          (u > 0.08 && Math.abs(branch) < 0.058)
        ) {
          ore[k] = 1;
          deposits++;
        }
      }
    }

  // A pair of distance sweeps caps the change in relief at the rim.
  // Taper only the unbroken rock. Drilled walls still expose a full section.
  for (const step of [1, -1]) {
    for (
      let k = step > 0 ? 0 : high.length - 1;
      k >= 0 && k < high.length;
      k += step
    ) {
      if (!high[k]) continue;
      const edge = hash(seed + 7, k, 0) < 0.4 ? 1 : 2;
      high[k] = Math.min(
        high[k],
        edge + Math.min(high[k - step], high[k - n * step]),
      );
      low[k] = Math.max(
        low[k],
        -edge + Math.max(low[k - step], low[k - n * step]),
      );
    }
  }
  for (let k = 0; k < removed.length; k++) if (removed[k]) high[k] = low[k] = 0;
  const positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    indices: number[] = [];
  const quad = (
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    halfHeight: number,
    color: RGB,
    shade: number,
    occlusion: number,
  ) => {
    const start = positions.length / 3;
    for (let corner = 0; corner < 4; corner++) {
      const a = ((corner === 0 || corner === 3 ? -1 : 1) * unit) / 2;
      const b = (corner < 2 ? -1 : 1) * halfHeight;
      // U cross V points outwards. Babylon uses clockwise faces in LH scenes.
      positions.push(
        x + (ny ? a : a * nz),
        y + (ny ? 0 : b),
        z + (ny ? -ny * b : -a * nx),
      );
      normals.push(nx, ny, nz);
      const gradient = ny ? 1 : 0.79 + 0.4 * (y + b);
      const value = shade * gradient * (corner < 2 ? occlusion : 1);
      colors.push(color[0] * value, color[1] * value, color[2] * value, 1);
    }
    indices.push(start, start + 2, start + 1, start, start + 3, start + 2);
  };
  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (!high[k]) continue;
      const x = (i + 0.5) * unit - 1,
        z = 1 - (j + 0.5) * unit;
      const vein = ore[k] && mineral !== "none" ? seams[mineral] : null;
      const fleck = hash(seed + 9, i, j),
        band = noise(seed + 10, x * 4, z * 4);
      const shade = 0.99 + band * 0.78 + (fleck - 0.5) * 0.35;
      // Most veins surface in short runs, leaving parts of the seam buried.
      const outcrop = vein && noise(seed + 8, x * 4, z * 4) > -0.12;
      const veinTop = outcrop
        ? high[k]
        : Math.max(1, Math.floor(high[k] * 0.45));
      const veinBottom = Math.ceil(low[k] * 0.26);
      let occlusion = 1;
      for (const [dx, dy] of directions) {
        const a = i + dx,
          b = j + dy;
        const neighbor = a < 0 || a >= n || b < 0 || b >= n ? -1 : b * n + a;
        const side = (
          lo: number,
          hi: number,
          material: RGB,
          brightness: number,
        ) => {
          if (hi <= lo) return;
          quad(
            x + (dx * unit) / 2,
            ((lo + hi) * unit) / 2,
            z - (dy * unit) / 2,
            dx,
            0,
            -dy,
            ((hi - lo) * unit) / 2,
            material,
            brightness,
            0.76,
          );
        };
        const surface = (lo: number, hi: number) => {
          if (hi <= lo) return;
          const value = shade * (removed[neighbor] ? 1.19 : 0.95);
          if (!vein || lo >= veinTop || hi <= veinBottom) {
            side(lo, hi, rock, value);
          } else {
            side(lo, veinBottom, rock, value);
            side(
              Math.max(lo, veinBottom),
              Math.min(hi, veinTop),
              vein,
              0.9 + 0.25 * fleck,
            );
            side(veinTop, hi, rock, value);
          }
        };
        if (!high[neighbor]) {
          surface(low[k], high[k]);
        } else {
          if (high[neighbor] > high[k]) occlusion *= 0.76;
          else if (high[neighbor] < high[k]) occlusion *= 1.065;
          surface(high[neighbor], high[k]);
          surface(low[k], low[neighbor]);
        }
      }
      quad(
        x,
        high[k] * unit,
        z,
        0,
        1,
        0,
        unit / 2,
        outcrop ? vein : rock,
        Math.max(0.5, occlusion) * (outcrop ? 0.93 + 0.27 * fleck : shade),
        0.96,
      );
      quad(x, low[k] * unit, z, 0, -1, 0, unit / 2, rock, shade, 0.96);
    }
  return {
    positions,
    normals,
    indices,
    colors,
    columns,
    excavated,
    deposits,
    high,
    low,
    ore,
    removed,
  };
}
