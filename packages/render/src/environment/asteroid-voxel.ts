import {
  ASTEROID_MINERALS,
  rockColumns,
  rockHash as hash,
  rockNoise as noise,
  type AsteroidMineral,
  type AsteroidShape,
  type RockColumns,
} from "@sidereal/sim/rock-shape";
import { crystalCluster } from "./asteroid-crystal";
import {
  connectedRock,
  limitFragments,
  separateRock,
  type AsteroidFracture,
} from "./asteroid-fracture";
export { ASTEROID_MINERALS };
export type { AsteroidMineral, AsteroidShape };

// Coordinates are normalized to the contact radius in the game's XY plane.
// A missing cell is a through-cut. Height is relief only, never collision data.
export interface AsteroidCut {
  x: number;
  y: number;
  radius: number;
  /** 0..1: how hot its walls still are from the beam. */
  heat?: number;
}
export const asteroidMineral = (appearance?: string): AsteroidMineral =>
  ASTEROID_MINERALS.find((id) => id === appearance) ?? "none";
export interface AsteroidRecipe {
  seed: number;
  shape?: AsteroidShape;
  fracture?: AsteroidFracture;
  resolution: number;
  mineral?: AsteroidMineral;
  cuts?: readonly AsteroidCut[];
  /** 0..1: how hot the cracks are. */
  heat?: number;
  /** Per column, 0 where a laser or a break has taken it away. */
  left?: Uint8Array;
  /** Per column, 0..1: how hot the walls around a hole still are. */
  glow?: Float32Array;
  /** Per column, the part that it will belong to when the rock breaks. */
  parts?: Uint8Array;
  /** Columns of another make than the usual ones, and what each of them holds. */
  columns?: RockColumns & { mineralOf(column: number): AsteroidMineral };
}
export const MAX_ASTEROID_CUTS = 32;
type RGB = readonly [number, number, number];
export const seams: Readonly<Record<Exclude<AsteroidMineral, "none">, RGB>> = {
  iron: [1.55, 0.53, 0.043],
  ice: [0.11, 0.69, 1.52],
  crystal: [1.01, 0.12, 1.95],
  copper: [0.2, 1.02, 0.54],
  titanium: [0.95, 1.1, 1.42],
  silica: [1.5, 1.32, 0.98],
  carbon: [1.42, 1.02, 0.3],
};
const hosts: Partial<Record<AsteroidMineral, RGB>> = {
  ice: [0.69, 0.84, 1.04],
  iron: [0.262, 0.226, 0.312],
  crystal: [0.505, 0.45, 0.551],
  titanium: [0.3, 0.235, 0.44],
  silica: [0.72, 0.41, 0.17],
  carbon: [0.135, 0.145, 0.2],
};
export const MOLTEN: RGB = [4.2, 1.2, 0.16];
/** The rock around the ore; plain stone varies a little with its seed. */
export function hostRock(mineral: AsteroidMineral, seed: number): RGB {
  const hue = hash(seed, 3, 8);
  return (
    hosts[mineral] ?? [0.44 + hue * 0.11, 0.43 + hue * 0.05, 0.57 - hue * 0.13]
  );
}
/** One indexed mesh. Only emit the uncovered spans on each side of a column.
 * An ore band can split an exposed side into at most three coplanar runs. */
export function buildAsteroid({
  seed,
  resolution: n,
  mineral = "none",
  shape = "boulder",
  fracture = "intact",
  cuts = [],
  heat = 0,
  left,
  glow,
  parts,
  columns: given,
}: AsteroidRecipe) {
  if (
    !Number.isInteger(n) ||
    n < 6 ||
    n > (given ? 128 : 64) ||
    cuts.length > MAX_ASTEROID_CUTS
  )
    throw new RangeError("Asteroid preview exceeds the mesh budget");
  const unit = 2 / n;
  const { high, low, pit, ore, grain } = given
    ? {
        ...given,
        high: given.high.slice(),
        low: given.low.slice(),
        ore: given.ore.slice(),
      }
    : rockColumns({ seed, resolution: n, mineral, shape });
  const sectors =
    parts ?? (fracture === "intact" ? undefined : new Uint8Array(n * n));
  const removed = new Uint8Array(n * n),
    hot = new Float32Array(n * n);
  const rock = hostRock(mineral, seed),
    cratered = shape === "cratered";
  let columns = 0,
    excavated = 0,
    deposits = 0;
  // The relief at the rim is that of the whole rock. A fresh cut changes neither the height nor the
  // ore of the columns that are left: a drilled wall shows a full section.
  if (left || cuts.length || (sectors && !parts))
    for (let k = 0; k < high.length; k++) {
      if (!high[k]) continue;
      const x = ((k % n) + 0.5) * unit - 1,
        y = (Math.floor(k / n) + 0.5) * unit - 1;
      if (left && !left[k]) {
        removed[k] = 1;
        hot[k] = glow?.[k] ?? 0;
      }
      for (const cut of cuts)
        if (Math.hypot(x - cut.x, y - cut.y) <= cut.radius) {
          removed[k] = 1;
          hot[k] = Math.max(hot[k]!, cut.heat ?? 0);
        }
      if (sectors && !parts) {
        const { cos: c, sin: s, phase, flatten } = grain,
          u = x * c - y * s,
          v = (y * c + x * s) * flatten,
          hills = noise(seed, 2.7 * u, 2.7 * v),
          grit = noise(seed + 1, 8 * x, 8 * y);
        const fault =
          u +
          0.046 * Math.sin(v * 13 + phase) +
          0.082 * grit -
          (shape === "binary" ? 0.252 : 0);
        sectors[k] =
          (fault > 0 ? 1 : 0) +
          (fracture === "shatter"
            ? (v + 0.12 * hills > 0 ? 2 : 0) +
              (Math.abs(fault) > 0.45 + 0.117 * grit ? 4 : 0)
            : 0);
      }
    }
  // The occupancy and seam are immutable for all surviving columns.
  const base = connectedRock(high, low);
  const crystals: number[] = [];
  for (let k = 0; k < high.length; k++) {
    if (!high[k]) continue;
    if (mineral === "crystal" && ore[k] && high[k] > n * 0.09) crystals.push(k);
    if (removed[k]) {
      excavated++;
      high[k] = low[k] = ore[k] = 0;
      continue;
    }
    columns++;
    deposits += ore[k];
  }
  const nodes = new Set<number>();
  const distance2 = (a: number, b: number) =>
    ((a % n) - (b % n)) ** 2 + (Math.floor(a / n) - Math.floor(b / n)) ** 2;
  crystals.sort((a, b) => hash(seed, a, 35) - hash(seed, b, 35));
  for (const k of crystals) {
    if (nodes.size === 7) break;
    if (![...nodes].some((j) => distance2(j, k) < (n * 0.116) ** 2))
      nodes.add(k);
  }
  const { ids, pieces } =
    sectors || excavated
      ? connectedRock(high, low, sectors)
      : { ids: base.ids, pieces: base.pieces.slice(0, 1) };
  limitFragments(pieces);
  separateRock(pieces);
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
  const fragments = pieces.map((piece) => {
    const first = positions.length / 3,
      indexStart = indices.length;
    for (const k of piece.cells) {
      const i = k % n,
        j = Math.floor(k / n);
      const x = (i + 0.5) * unit - 1,
        z = 1 - (j + 0.5) * unit;
      const holds = given?.mineralOf(k) ?? mineral,
        vein = ore[k] && holds !== "none" ? seams[holds] : null;
      const fleck = hash(seed + 9, i, j),
        band = noise(seed + 10, x * 4, z * 4);
      const craterShadow = 1 - pit[k] * (cratered ? 0.82 : 0.56);
      const shade = (1.02 + band * 0.72 + (fleck - 0.5) * 0.42) * craterShadow;
      const warm = ore[k + 1] + ore[k - 1] + ore[k + n] + ore[k - n];
      const basalt: RGB =
        warm && mineral === "iron"
          ? [rock[0] + 0.125 * warm, rock[1], rock[2]]
          : rock;
      // Most veins surface in short runs, leaving parts of the seam buried.
      const outcrop =
        vein &&
        // From afar there are too few cells for any of them to be hidden.
        (n < 12 ||
          holds === "ice" ||
          holds === "titanium" ||
          holds === "silica" ||
          holds === "carbon" ||
          noise(seed + 8, x * 4, z * 4) >
            (holds === "crystal" ? 0.095 : holds === "iron" ? -0.3 : -0.12));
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
          // A fresh fracture exposes dark internal layers. Keep the outer
          // skin compact and split only tall, newly exposed sections.
          const cutFace =
            removed[neighbor] || (high[neighbor] && ids[k] !== ids[neighbor]);
          if (cutFace && hi - lo > 4) {
            const split = Math.round((lo + hi) / 2);
            const strata = noise(seed + 47, (i + j) * 0.34, split * 0.48);
            side(lo, split, material, brightness * (0.84 + strata * 0.51));
            side(split, hi, material, brightness * (1 - strata * 0.47));
            return;
          }
          // Uneven: white-hot spots, a red skin, and char that has cooled already.
          const melt = cutFace
            ? (hot[neighbor] || heat) *
              Math.min(
                1,
                Math.max(
                  0.12,
                  1.5 * hash(seed + 41, k, neighbor + lo * 977) - 0.18,
                ),
              )
            : 0;
          if (melt) {
            material = [
              material[0] + (MOLTEN[0] - material[0]) * melt,
              material[1] + (MOLTEN[1] - material[1]) * melt,
              material[2] + (MOLTEN[2] - material[2]) * melt,
            ];
            brightness += (1 - brightness) * melt;
          }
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
        if (!high[neighbor] || ids[k] !== ids[neighbor]) {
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
        outcrop ? vein : basalt,
        outcrop ? 0.99 + 0.44 * fleck : Math.max(0.4, occlusion) * shade,
        outcrop ? 0.71 : 0.92,
      );
      quad(x, low[k] * unit, z, 0, -1, 0, unit / 2, rock, shade, 0.96);
      if (nodes.has(k)) {
        crystalCluster(
          { positions, normals, colors, indices },
          x,
          high[k] * unit,
          z,
          0.17 + 0.244 * fleck,
          fleck,
        );
      }
    }
    return {
      ...piece,
      first,
      count: positions.length / 3 - first,
      indexStart,
      indexCount: indices.length - indexStart,
    };
  });
  return {
    fragments,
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
