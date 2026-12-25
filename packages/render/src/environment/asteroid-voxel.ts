import { crystalCluster } from "./asteroid-crystal";
import {
  connectedRock,
  limitFragments,
  separateRock,
  type AsteroidFracture,
} from "./asteroid-fracture";
export type AsteroidShape =
  "boulder" | "cratered" | "ridge" | "binary" | "dumbbell" | "arch";

// Coordinates are normalized to the contact radius in the game's XY plane.
// A missing cell is a through-cut. Height is relief only, never collision data.
export interface AsteroidCut {
  x: number;
  y: number;
  radius: number;
  /** 0..1: how hot its walls still are from the beam. */
  heat?: number;
}
/** What a rock can show. Each has a pattern and a brightness of its own besides its colour, so they stay
 * apart in grey as well: a sunken thread, broad knots, pale ice, spikes, straight bars, rings, dots. */
export const ASTEROID_MINERALS = [
  "iron",
  "ice",
  "copper",
  "crystal",
  "titanium",
  "silica",
  "carbon",
] as const;
export type AsteroidMineral = "none" | (typeof ASTEROID_MINERALS)[number];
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
const MOLTEN: RGB = [4.2, 1.2, 0.16];
/** The rock around the ore; plain stone varies a little with its seed. */
export function hostRock(mineral: AsteroidMineral, seed: number): RGB {
  const hue = hash(seed, 3, 8);
  return (
    hosts[mineral] ?? [0.44 + hue * 0.11, 0.43 + hue * 0.05, 0.57 - hue * 0.13]
  );
}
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
  shape = "boulder",
  fracture = "intact",
  cuts = [],
  heat = 0,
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
  const sectors = fracture === "intact" ? undefined : new Uint8Array(n * n);
  const pit = new Float32Array(n * n);
  const ore = new Uint8Array(n * n),
    removed = new Uint8Array(n * n),
    hot = new Float32Array(n * n);
  const phase = hash(seed, 1, 2) * Math.PI * 2,
    c = Math.cos(phase),
    s = Math.sin(phase);
  const flatten = 1.02 + hash(seed, 9, 4) * 0.39;
  const rock = hostRock(mineral, seed);
  const binary = shape === "binary" || shape === "dumbbell";
  const cratered = shape === "cratered";
  const craters = Array.from({ length: 6 }, (_, i) => {
    const angle = hash(seed, i, 12) * Math.PI * 2,
      d = hash(seed, i, 13) * 0.69;
    return {
      x: d * Math.cos(angle),
      y: d * Math.sin(angle),
      r: 0.075 + hash(seed, i, 14) * 0.18,
    };
  });
  if (cratered) {
    craters[0] = { x: 0.21, y: -0.22, r: 0.355 };
    craters[1] = { x: -0.39, y: 0.16, r: 0.21 };
    craters[2] = { x: 0.28, y: 0.39, r: 0.16 };
  }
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
      const roughness = 0.065 * hills + 0.043 * grit;
      let depth = contour * contour - u * u - v * v;
      if (binary) {
        // An uneven contact pair and a curved, narrow-waisted pair use
        // different necks. Preserve the neck down to the field's far LOD.
        const twin = shape === "dumbbell";
        const a = twin ? 0.55 : 0.329,
          b = twin ? 0.55 : 0.591;
        const r = twin ? 0.42 : 0.632,
          r2 = twin ? 0.409 : 0.389;
        const t = v - 0.087 * Math.sin(4.4 * u + phase);
        const lobe = (r + roughness) ** 2 - (u + a) ** 2 - (t - 0.027) ** 2;
        const bud = (r2 + roughness) ** 2 - (u - b) ** 2 - (t + 0.024) ** 2;
        const waist = Math.max(twin ? 0.132 : 0.177, unit * 0.99);
        depth = Math.max(
          lobe,
          bud,
          waist * waist - t * t - (u - (b - a) / 2) ** 2 * 0.076,
        );
      } else if (shape === "ridge") {
        const ridge = v - 0.18 * Math.sin(5 * u + phase);
        depth =
          0.49 * (contour ** 2 - u * u) - ridge * ridge * 1.27 + roughness;
      } else if (shape === "arch") {
        // A breached annulus gives a recognisable silhouette from orbit.
        const gap = Math.hypot(u - 0.37, v + 0.03) - 0.54 + roughness;
        depth = Math.min(depth, gap) * 0.85;
      } else if (cratered) {
        depth = 0.785 - u * u - 0.8 * v * v + roughness * 2.2;
      }
      if (depth <= 0) continue;
      for (const cut of cuts)
        if (Math.hypot(x - cut.x, y - cut.y) <= cut.radius) {
          removed[k] = 1;
          hot[k] = Math.max(hot[k]!, cut.heat ?? 0);
        }
      if (sectors) {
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
      const h =
        (binary ? 0.92 : 0.79) * Math.sqrt(Math.min(depth, 1 - x * x - y * y));
      // Short ledges break up the regular staircase on steep slopes.
      const ledge = noise(seed + 24, x * 18, y * 18);
      let top = h + 0.19 * grit + 0.14 * hills + 0.096 * ledge;
      for (const crater of craters) {
        const d = Math.hypot(x - crater.x, y - crater.y) / crater.r;
        if (d >= 1.24) continue;
        const depression = Math.max(0, 1 - d * d);
        pit[k] = Math.max(pit[k], depression);
        top +=
          crater.r *
          (0.31 * Math.max(0, 1 - Math.abs(d - 1) * 4) -
            (cratered ? 1.2 : 0.75) * depression);
      }
      high[k] = Math.max(1, Math.round(top / unit));
      low[k] = -Math.max(
        1,
        Math.round((h + 0.2 * noise(seed + 2, 5 * x, 5 * y)) / unit),
      );
      // Keep the intact rim until after erosion. A fresh cut must not
      // change the height or ore content of surviving columns.

      if (mineral !== "none") {
        const distance =
          v +
          0.23 * Math.sin(4.7 * u + phase) +
          0.25 * noise(seed + 3, 4 * u, 4 * v);
        const branch = distance - 0.49 * Math.sin(2.95 * u - 0.3);
        const width = mineral === "iron" ? Math.max(0.05, unit * 0.45) : 0.092;
        const pocket =
          (mineral === "ice" && noise(seed + 15, 3 * u, 3 * v) > 0.263) ||
          (mineral === "copper" && noise(seed + 15, 4.4 * u, 4.4 * v) > 0.21);
        let found =
          Math.abs(distance) < width + 0.08 * grit ||
          (u > 0.08 && Math.abs(branch) < 0.058) ||
          pocket;
        if (mineral === "titanium") {
          // Straight bars side by side along the grid, some of them broken off.
          const [along, across] = hash(seed, 4, 21) < 0.5 ? [i, j] : [j, i],
            step = Math.max(3, Math.round(n / 4.7)),
            lane = Math.floor(across / step);
          found =
            across % step < Math.max(1, Math.round(n / 15)) &&
            noise(seed + 21, (along / n) * 5 + 0.5, 9 * lane + 0.5) > -0.27;
        } else if (mineral === "silica") {
          // Rings about one heart like those of an agate, a cell of ore and two or more of rock.
          const heart = [
              0.43 + 0.14 * hash(seed, 5, 21),
              0.62 - 0.1 * hash(seed, 6, 21),
            ],
            step = Math.max(3, Math.round(n / 5.2)),
            r = Math.hypot(i + 0.5 - heart[0]! * n, j + 0.5 - heart[1]! * n);
          found =
            Math.round(r + 0.12 * step) % step <
              Math.max(1, Math.round(n / 16)) && r < n * 0.46;
        } else if (mineral === "carbon") {
          // Beads in black rock, evenly spread, never two side by side.
          const step = Math.max(2, Math.round(n / 9)),
            row = Math.floor(j / step),
            col = Math.floor((i + (row % 2) * Math.ceil(step / 2)) / step),
            size = n > 24 ? 2 : 1;
          found =
            j % step < size &&
            (i + (row % 2) * Math.ceil(step / 2)) % step < size &&
            hash(seed + 31, col, row) > 0.22;
        }
        if (found) {
          ore[k] = 1;
          if (mineral === "iron")
            high[k] = Math.max(1, high[k] - Math.ceil(0.037 * n));
          else if (
            mineral === "titanium" ||
            mineral === "silica" ||
            (mineral === "copper" && pocket)
          )
            high[k] += Math.ceil(0.03 * n);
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
  // Reject stray specks from the sampling step before applying damage.
  // The occupancy and seam are then immutable for all surviving columns.
  const base = connectedRock(high, low);
  for (const p of base.pieces.slice(1))
    for (const k of p.cells) removed[k] = high[k] = low[k] = ore[k] = 0;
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
      const vein = ore[k] && mineral !== "none" ? seams[mineral] : null;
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
          mineral === "ice" ||
          mineral === "titanium" ||
          mineral === "silica" ||
          mineral === "carbon" ||
          noise(seed + 8, x * 4, z * 4) >
            (mineral === "crystal"
              ? 0.095
              : mineral === "iron"
                ? -0.3
                : -0.12));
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
