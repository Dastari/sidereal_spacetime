import type { AsteroidMineral } from "@sidereal/sim/rock-shape";
import {
  cells3,
  clamp,
  hash3,
  newCell,
  noise3,
  smooth,
  softMin,
} from "@sidereal/sim/rock-noise";
import { LARGE_M, landscapeOf } from "./large";
import { netOf, type Field } from "./net";
import { distanceMap, softMap, type PlanMap } from "./plan";

/**
 * The two looks of rocks that a laser carves: bare ones are cut stone, those with ore have a crust and a
 * heart. Both are made from the cells that the server has
 * anyway (`rock-pieces.ts`): its outline in the plane of the ships is that of the cells, so ships, shots
 * and people meet the rock where they see it. What lies above and below that plane is only picture.
 */
export type RockLook = "facets" | "geode";
export type RGB = readonly [number, number, number];
/** The ores that a rock can show: those of the game's rocks today, and two more of the dark field. */
export type RockMineral = AsteroidMineral | "nickel" | "uranium";

export interface RockVein {
  mineral: RockMineral;
  /** Per cell, 1 where it is and may be seen: in a cut and beside it. */
  mask: ArrayLike<number>;
}
export interface RockVolume {
  look: RockLook;
  seed: number;
  n: number;
  radius: number;
  solid: ArrayLike<number>;
  /** Per cell, 0 where a laser took it. */
  left?: ArrayLike<number>;
  /** Per cell, 0..1: how hot the place still is where one was. */
  heat?: ArrayLike<number>;
  host: RockMineral;
  /** The first is the one whose colour the cracks have. */
  veins: readonly RockVein[];
  /** Squares of the skin, 1 where the first ore comes up to it (`rock-sight.ts`). */
  skinOre?: { n: number; mask: ArrayLike<number> };
  /** How high it is for its width, 0.4 to 1. */
  tall?: number;
  /** Metres: a massive rock is a quarry with a low top and a floor under each cut. */
  quarry?: { top: number; floor: number };
  /** A part that came loose from a large rock: its radius. It is no tower as high as its old rock. */
  pieceM?: number;
  /** The rock is about to break: the part that each cell belongs to, from 1 on, and how far it is, 0 to 1. */
  cracks?: { parts: ArrayLike<number>; far: number };
  /** Only what lies higher than this is wanted. */
  above?: number;
  /** Width of a triangle in metres. */
  step: number;
}
export interface RockSkin {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Linear colour, and how much of it shines by itself. */
  colors: Float32Array;
  /** Metal, roughness, how much of a side crack is there, and half the width of a main seam. */
  skin: Float32Array;
  /** Colour of the ore in the seams, and how wide they are. */
  vein: Float32Array;
  /** Metal, roughness and shine of that vein. */
  veinSkin: Float32Array;
  /** Metres to the nearest main crack and the nearest side one, each with its sign. */
  lines: Float32Array;
  /** How hot it was when it was made: the light of a fresh cut, which goes in the shader. */
  heat: Float32Array;
  asked: number;
}

/** Bare rock of each kind, its paler or deeper second tone, and what is under its skin. Linear. */
interface Stone {
  a: RGB;
  b: RGB;
  /** Freshly broken. */
  fresh: RGB;
  rough: number;
  metal: number;
}
export const STONES: Readonly<Record<RockMineral, Stone>> = {
  none: {
    a: [0.045, 0.038, 0.034],
    b: [0.1, 0.084, 0.074],
    fresh: [0.2, 0.165, 0.135],
    ...{ rough: 0.88, metal: 0 },
  },
  iron: {
    a: [0.042, 0.029, 0.024],
    b: [0.098, 0.062, 0.047],
    fresh: [0.17, 0.112, 0.084],
    ...{ rough: 0.8, metal: 0.05 },
  },
  copper: {
    a: [0.034, 0.04, 0.037],
    b: [0.08, 0.094, 0.085],
    fresh: [0.16, 0.16, 0.135],
    ...{ rough: 0.8, metal: 0 },
  },
  ice: {
    a: [0.1, 0.135, 0.165],
    b: [0.27, 0.34, 0.39],
    fresh: [0.27, 0.44, 0.56],
    ...{ rough: 0.4, metal: 0 },
  },
  nickel: {
    a: [0.036, 0.037, 0.036],
    b: [0.084, 0.083, 0.077],
    fresh: [0.155, 0.15, 0.135],
    ...{ rough: 0.8, metal: 0.05 },
  },
  uranium: {
    a: [0.03, 0.032, 0.027],
    b: [0.07, 0.074, 0.06],
    fresh: [0.125, 0.13, 0.1],
    ...{ rough: 0.84, metal: 0 },
  },
  crystal: {
    a: [0.032, 0.03, 0.042],
    b: [0.075, 0.069, 0.096],
    fresh: [0.13, 0.115, 0.175],
    ...{ rough: 0.65, metal: 0 },
  },
  titanium: {
    a: [0.038, 0.044, 0.053],
    b: [0.092, 0.104, 0.125],
    fresh: [0.19, 0.21, 0.245],
    ...{ rough: 0.65, metal: 0.15 },
  },
  silica: {
    a: [0.1, 0.077, 0.052],
    b: [0.21, 0.165, 0.11],
    fresh: [0.35, 0.28, 0.19],
    ...{ rough: 0.75, metal: 0 },
  },
  carbon: {
    a: [0.014, 0.015, 0.02],
    b: [0.032, 0.034, 0.045],
    fresh: [0.07, 0.07, 0.085],
    ...{ rough: 0.45, metal: 0.05 },
  },
};
interface Ore {
  colour: RGB;
  metal: number;
  rough: number;
  /** Shines by itself. */
  glow: number;
  /** Metres that it stands out of the rock, or lies in it. */
  out: number;
}
export const ORES: Readonly<Record<RockMineral, Ore>> = {
  none: {
    colour: [0.4, 0.33, 0.26],
    ...{ metal: 0, rough: 0.6, glow: 0, out: 0.1 },
  },
  iron: {
    colour: [0.62, 0.37, 0.24],
    ...{ metal: 0.9, rough: 0.36, glow: 0.04, out: 0.12 },
  },
  copper: {
    colour: [0.86, 0.36, 0.17],
    ...{ metal: 0.9, rough: 0.3, glow: 0.05, out: 0.16 },
  },
  ice: {
    colour: [0.4, 0.56, 0.64],
    ...{ metal: 0, rough: 0.12, glow: 0.08, out: 0.05 },
  },
  nickel: {
    colour: [0.7, 0.66, 0.5],
    ...{ metal: 0.95, rough: 0.28, glow: 0.03, out: 0.14 },
  },
  // Black and heavy like pitch, with a weak yellow-green light that one sees only in the dark.
  uranium: {
    colour: [0.075, 0.1, 0.03],
    ...{ metal: 0.35, rough: 0.22, glow: 0.45, out: 0.16 },
  },
  crystal: {
    colour: [0.17, 0.07, 0.38],
    ...{ metal: 0, rough: 0.1, glow: 0.4, out: 0.22 },
  },
  titanium: {
    colour: [0.66, 0.74, 0.84],
    ...{ metal: 0.95, rough: 0.24, glow: 0.03, out: -0.16 },
  },
  silica: {
    colour: [0.72, 0.65, 0.52],
    ...{ metal: 0, rough: 0.12, glow: 0.1, out: 0.1 },
  },
  carbon: {
    colour: [0.85, 0.6, 0.24],
    ...{ metal: 0.9, rough: 0.26, glow: 0.06, out: 0.1 },
  },
};

/** What a look does with the plain body of a rock. `body` and `cut` are more than 0 inside. */
interface Making {
  /** At most so far does it move the skin, in metres. */
  slack: number;
  body(x: number, y: number, z: number, plain: number): number;
  cut(x: number, y: number, z: number, plain: number): number;
  /** Colour of the bare rock into `out`. `deep`: metres under the old skin. */
  paint(
    x: number,
    y: number,
    z: number,
    deep: number,
    fresh: number,
    out: Paint,
  ): void;
}
interface Paint {
  r: number;
  g: number;
  b: number;
  glow: number;
  metal: number;
  rough: number;
}
const mixTo = (p: Paint, [r, g, b]: RGB, t: number) => {
  p.r += (r - p.r) * t;
  p.g += (g - p.g) * t;
  p.b += (b - p.b) * t;
};

interface Plain {
  rock: RockVolume;
  stone: Stone;
  ore: Ore;
  /** The body before any look, and the way to its skin. */
  body: Field;
  outline: PlanMap;
  /** Metres to the nearest crack, about. */
  crack(x: number, y: number, z: number): number;
}

/**
 * The cracks of a rock, in which its ore lies: long main ones, and side ones that leave them on one side
 * and run out. Each is where a noise is 0, so that between the corners of large triangles it stays a
 * clean line, and the grooves of the shape and the lines of the shader are the same.
 */
export function cracksOf(seed: number, R: number) {
  const long = clamp(R * 0.5, 4.2, 34),
    turn = hash3(seed, 3, 3, 9) * Math.PI,
    lean = 0.35 + 0.5 * hash3(seed, 3, 4, 9),
    [cs, sn] = [Math.cos(turn), Math.sin(turn)],
    [cl, sl] = [Math.cos(lean), Math.sin(lean)];
  const at = (
    which: number,
    size: number,
    x: number,
    y: number,
    z: number,
  ): number => {
    // Stretched along the way the rock was torn, and never straight for long.
    const u = (x * cs + z * sn) * cl + y * sl,
      v = y * cl - (x * cs + z * sn) * sl,
      w = z * cs - x * sn,
      [a, b, c] = which ? [w, v, u] : [u, v, w];
    return (
      noise3(
        seed + 50 + which,
        a / (1.9 * size),
        b / (1.1 * size),
        c / (0.8 * size),
      ) +
      0.2 *
        noise3(
          seed + 52 + which,
          a / (0.42 * size),
          b / (0.42 * size),
          c / (0.36 * size),
        ) +
      0.06 *
        noise3(
          seed + 54 + which,
          x / (0.13 * size),
          y / (0.13 * size),
          z / (0.13 * size),
        )
    );
  };
  const sides = long * 0.5,
    /** How much of a side crack is there, by the way from the main one. */
    side = (main: number) =>
      smooth(-0.03 * long, 0.01 * long, main) *
      (1 - smooth(0.12 * long, 0.42 * long, main)),
    /** About how far noise of this size goes down in a metre. */
    fall = 0.95;
  /** Metres to where a noise is 0, with its sign. */
  const metres = (
    which: number,
    size: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const e = 0.03 * size,
      v = at(which, size, x, y, z),
      g =
        Math.hypot(
          at(which, size, x + e, y, z) - v,
          at(which, size, x, y + e, z) - v,
          at(which, size, x, y, z + e) - v,
        ) / e;
    return clamp(
      v / Math.max(g, (0.45 * fall) / size),
      -0.4 * size,
      0.4 * size,
    );
  };
  return {
    long,
    side,
    /** Metres to the main crack and to the nearest side one, each with its sign. */
    lines(x: number, y: number, z: number): [number, number] {
      return [metres(0, long, x, y, z), metres(1, sides, x, y, z)];
    },
    /** The same, near enough for the shape, and quicker. */
    near(x: number, y: number, z: number) {
      const main = (at(0, long, x, y, z) * long) / 1.5,
        there = side(main);
      if (there < 0.05) return Math.abs(main);
      const other =
        Math.abs((at(1, sides, x, y, z) * sides) / 1.5) + (1 - there) * 1.4;
      return Math.min(Math.abs(main), other);
    },
  };
}

/** Large flat faces with bevelled edges, like cut stone: the hulls of the ships have the same edges. */
function facets({ rock, stone, body }: Plain): Making {
  const { radius: R, seed } = rock,
    G = clamp(R * 0.3, 1.5, 4 + R * 0.09),
    bevel = clamp(G * 0.07, 0.12, 0.3),
    buckets = new Map<number, number[]>(),
    site: number[] = [],
    key = (a: number, b: number, c: number) =>
      (a + 512) * 1048576 + (b + 512) * 1024 + c + 512,
    reach = Math.ceil((R * 1.15) / G),
    deep = rock.quarry ? Math.ceil((R * 0.7) / G) : reach;
  for (let c = -reach; c <= reach; c++)
    for (let b = -deep; b <= deep; b++)
      for (let a = -reach; a <= reach; a++) {
        let x = (a + hash3(seed, a, b, c)) * G,
          y = (b + hash3(seed + 1, a, b, c)) * G,
          z = (c + hash3(seed + 2, a, b, c)) * G,
          v = body(x, y, z);
        if (Math.abs(v) > G * 0.75) continue;
        let nx = 0,
          ny = 0,
          nz = 0;
        const e = 0.25 * G;
        for (let i = 0; i < 3; i++) {
          nx = body(x - e, y, z) - body(x + e, y, z);
          ny = body(x, y - e, z) - body(x, y + e, z);
          nz = body(x, y, z - e) - body(x, y, z + e);
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l;
          ny /= l;
          nz /= l;
          x += nx * v;
          y += ny * v;
          z += nz * v;
          v = body(x, y, z);
        }
        const [i, j, k] = [
          Math.floor(x / G),
          Math.floor(y / G),
          Math.floor(z / G),
        ];
        let free = true;
        for (let dz = -1; free && dz <= 1; dz++)
          for (let dy = -1; free && dy <= 1; dy++)
            for (let dx = -1; free && dx <= 1; dx++)
              for (const s of buckets.get(key(i + dx, j + dy, k + dz)) ?? [])
                if (
                  Math.hypot(site[s]! - x, site[s + 1]! - y, site[s + 2]! - z) <
                  G * 0.62
                )
                  free = false;
        if (!free) continue;
        // A little out of true, so that no two rocks are cut alike.
        const w = 0.5;
        nx += w * (hash3(seed + 5, a, b, c) - 0.5);
        ny += w * (hash3(seed + 6, a, b, c) - 0.5);
        nz += w * (hash3(seed + 7, a, b, c) - 0.5);
        const l = Math.hypot(nx, ny, nz),
          id = site.length,
          at = key(i, j, k);
        site.push(
          ...[x, y, z, nx / l, ny / l, nz / l],
          (hash3(seed + 8, a, b, c) - 0.35) * 0.1 * G,
          hash3(seed + 9, a, b, c),
        );
        const there = buckets.get(at);
        if (there) there.push(id);
        else buckets.set(at, [id]);
      }
  let tone = 0.5;
  const planes = (x: number, y: number, z: number, plain: number) => {
      const i = Math.floor(x / G),
        j = Math.floor(y / G),
        k = Math.floor(z / G);
      let v = Infinity,
        least = Infinity;
      for (let dz = -1; dz <= 1; dz++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const list = buckets.get(key(i + dx, j + dy, k + dz));
            if (!list) continue;
            for (const s of list) {
              const ax = site[s]! - x,
                ay = site[s + 1]! - y,
                az = site[s + 2]! - z,
                d = Math.sqrt(ax * ax + ay * ay + az * az),
                past = Math.max(0, d - 0.95 * G);
              if (d > 1.45 * G) continue;
              const g =
                ax * site[s + 3]! +
                ay * site[s + 4]! +
                az * site[s + 5]! +
                site[s + 6]! +
                (past * past * 1.7) / G;
              if (g < least) {
                least = g;
                tone = site[s + 7]!;
              }
              v = v === Infinity ? g : softMin(v, g, bevel);
            }
          }
      return v === Infinity
        ? plain
        : clamp(v, plain - 0.32 * G, plain + 0.12 * G);
    },
    cell = newCell(),
    W = clamp(R * 0.17, 1.1, 2.4);
  return {
    slack: G * 0.32,
    body: planes,
    cut(x, y, z, plain) {
      // Broken faces lie every which way.
      cells3(seed + 20, x / W, y / W, z / W, cell);
      const u = cell.id * 6.283,
        t = cell.id * 57 - Math.floor(cell.id * 57);
      return (
        plain +
        W *
          (0.3 * (t - 0.5) +
            0.42 *
              ((x / W - cell.x) * Math.cos(u) +
                (z / W - cell.z) * Math.sin(u) +
                (y / W - cell.y) * (t - 0.5)))
      );
    },
    paint(x, y, z, deep, fresh, out) {
      if (fresh) {
        cells3(seed + 20, x / W, y / W, z / W, cell);
        const bands = noise3(seed + 30, x * 0.13, y * 0.8, z * 0.13);
        mixTo(out, stone.b, 1);
        mixTo(out, stone.fresh, 0.55 + 0.3 * bands + 0.3 * (cell.id - 0.5));
        out.rough = stone.rough * 0.75;
        return;
      }
      planes(x, y, z, deep);
      mixTo(out, stone.b, clamp(tone * 2.1 - 0.55 + 0.03 * y));
      out.rough = stone.rough * (0.85 + 0.3 * tone);
    },
  };
}

/** Dark plates of old crust with craters in it; under them paler rock, and at the heart coloured crystal. */
function geode({ rock, stone, ore, body, crack }: Plain): Making {
  const { radius: R, seed, quarry } = rock,
    crust = clamp(R * 0.1, 0.65, 1.4 + R * 0.015),
    S = quarry ? 4.2 : clamp(R * 0.13, 0.75, 1.8),
    // Broken stone lies flat on the floor of a quarry.
    broken = quarry ? 0.3 : 1,
    // Cracks as wide as the triangles of a large rock can show.
    wide = clamp(R * 0.034, 0.9, 3),
    flecks = quarry ? 9 : 2.6,
    // Glass grows into the heart; metal lies in it as seams.
    glass = ore.metal > 0.5 ? 0.12 : 0.7,
    cell = newCell(),
    craters: number[] = [],
    /** Most rocks have one crater or two, some none, few many. */
    most = [0, 1, 1, 2, 2, 5][Math.floor(6 * hash3(seed + 30, 1, 0, 0))]!;
  for (let i = 0; i < 14 && craters.length < most * 4; i++) {
    const phi = hash3(seed + 31, i, 0, 0) * 6.283,
      y = -0.2 + 1.15 * hash3(seed + 32, i, 0, 0),
      flat = Math.sqrt(Math.max(0, 1 - y * y));
    let d = R * 1.3;
    const [dx, dy, dz] = [Math.cos(phi) * flat, y, Math.sin(phi) * flat];
    while (d > 0 && body(dx * d, dy * d, dz * d) < 0) d -= 0.3;
    if (d > 0)
      craters.push(
        ...[dx * d, dy * d, dz * d],
        R * (0.1 + (quarry ? 0.1 : 0.2) * hash3(seed + 33, i, 0, 0) ** 1.6),
      );
  }
  const bowl = (x: number, y: number, z: number) => {
    let v = 0;
    for (let i = 0; i < craters.length; i += 4) {
      const r = craters[i + 3]!,
        d =
          Math.sqrt(
            (x - craters[i]!) ** 2 +
              (y - craters[i + 1]!) ** 2 +
              (z - craters[i + 2]!) ** 2,
          ) /
            r +
          // Old and broken, not a ring.
          0.42 * noise3(seed + 36, (1.7 * x) / r, (1.7 * y) / r, (1.7 * z) / r);
      if (d < 1.5)
        v +=
          r *
          (0.11 * Math.exp(-(((d - 1) / 0.24) ** 2)) -
            (quarry ? 0.28 : 0.5) * Math.max(0, 1 - d * d));
    }
    return v;
  };
  const spikes = (x: number, y: number, z: number) => {
    cells3(seed + 37, x / S, y / S, z / S, cell);
    const u = cell.id * 6.283,
      c = cell.id * 91 - Math.floor(cell.id * 91);
    return (
      S *
      broken *
      (0.55 * (c - 0.4) +
        0.75 *
          ((x / S - cell.x) * Math.cos(u) + (z / S - cell.z) * Math.sin(u)) +
        0.5 * (y / S - cell.y) * (c - 0.5))
    );
  };
  return {
    slack: crust * 1.4 + R * 0.12,
    body(x, y, z, plain) {
      const g = crack(x, y, z);
      return (
        plain +
        bowl(x, y, z) -
        crust * 0.95 * (1 - smooth(0.1 * wide, 0.7 * wide, g)) +
        crust * 0.3 * smooth(0.5 * wide, 3 * wide, g) +
        0.1 * noise3(seed + 38, x / 0.9, y / 0.9, z / 0.9)
      );
    },
    cut(x, y, z, plain) {
      const deep = body(x, y, z);
      return (
        plain +
        (deep > crust
          ? spikes(x, y, z) * smooth(crust, crust * 2.2, deep)
          : 0.3)
      );
    },
    paint(x, y, z, deep, fresh, p) {
      if (!fresh) {
        const mottle = noise3(
            seed + 39,
            (0.8 * x + 0.6 * z) / flecks,
            (y + 0.4 * x) / flecks,
            (0.8 * z - 0.6 * x) / flecks,
          ),
          field = noise3(
            seed + 40,
            x / (0.4 * R),
            y / (0.4 * R),
            z / (0.4 * R),
          );
        mixTo(p, stone.b, clamp(0.28 + 0.24 * mottle + 0.45 * field));
        return;
      }
      if (deep < crust * 0.95) {
        mixTo(p, stone.b, 0.2);
        return;
      }
      const heart = smooth(crust * 1.7, crust * 3.2, deep);
      spikes(x, y, z);
      const id = cell.id;
      mixTo(p, stone.b, 1);
      mixTo(p, stone.fresh, 0.35 + 0.65 * id);
      const alive = quarry ? 0 : glass;
      mixTo(p, ore.colour, alive * heart * (0.3 + 0.55 * id));
      p.glow = alive * heart * (0.08 + 0.35 * ore.glow * id);
      p.rough = stone.rough - 0.45 * heart * glass;
    },
  };
}
const MAKERS = { facets, geode };

/** Only what lies above a height: the part of a large rock that goes away while a ship is in its cut. */
export function rockLid(skin: RockSkin, above: number): RockSkin {
  const { indices, positions } = skin,
    kept: number[] = [];
  for (let i = 0; i < indices.length; i += 3)
    if ([0, 1, 2].some((k) => positions[3 * indices[i + k]! + 1]! > above))
      kept.push(indices[i]!, indices[i + 1]!, indices[i + 2]!);
  return { ...skin, indices: Uint32Array.from(kept) };
}

/** 1 where rock stands. The skin bulges over the cells; what bulges goes with the cell nearest to it. */
function standing(
  solid: ArrayLike<number>,
  left: ArrayLike<number>,
  n: number,
) {
  const out = new Uint8Array(n * n).fill(2),
    next: number[] = [];
  for (let k = 0; k < n * n; k++)
    if (solid[k]) {
      out[k] = left[k] ? 1 : 0;
      next.push(k);
    }
  for (let at = 0; at < next.length; at++) {
    const k = next[at]!,
      i = k % n;
    for (const to of [i > 0 ? k - 1 : -1, i < n - 1 ? k + 1 : -1, k - n, k + n])
      if (out[to] === 2) {
        out[to] = out[k]!;
        next.push(to);
      }
  }
  return out;
}

/** A rectangle seen from above, in metres: x0, z0, x1, z1. */
export type RockPart = readonly [number, number, number, number];
export const buildRock = (rock: RockVolume, part?: RockPart): RockSkin =>
  rockBuilder(rock)(part);
/** Works out what a rock is like, and answers what makes its skin: all of it, or only a part, for after a
 * cut only the parts round it are made again. */
export function rockBuilder(rock: RockVolume): (part?: RockPart) => RockSkin {
  const { n, radius: R, seed, solid, left, quarry, step } = rock,
    outline = distanceMap(solid, n, R),
    whole = !left || solid === left,
    gone = whole ? undefined : standing(solid, left!, n),
    cutPlan = gone && distanceMap(gone, n, R),
    heat = rock.heat && softMap(rock.heat, n, R),
    veins = rock.veins.map(({ mineral, mask }) => ({
      ore: ORES[mineral],
      mineral,
      at: distanceMap(mask, n, R),
    }));
  const onSkin =
      rock.skinOre && distanceMap(rock.skinOre.mask, rock.skinOre.n, R),
    cracks = cracksOf(seed, R),
    /** Half the width of a main seam in metres. */
    seam = clamp(0.1 + R * 0.0125, 0.16, 1);
  let widest = 0;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      widest = Math.max(
        widest,
        outline(((i + 0.5) * 2 * R) / n - R, ((j + 0.5) * 2 * R) / n - R),
      );
  widest = Math.max(widest, 0.2 * R);
  const tall = rock.tall ?? 0.62 + 0.3 * hash3(seed, 7, 7, 7),
    up = widest * tall,
    lean = 0.16 * (hash3(seed, 8, 1, 1) - 0.5),
    leanZ = 0.16 * (hash3(seed, 8, 2, 1) - 0.5),
    big = clamp(R * 0.6, 3, 24);
  /** Large planes where pieces came off, above and below: they never cut into the outline of the cells. */
  const planes =
    rock.look !== "geode" || rock.quarry
      ? []
      : Array.from({ length: 7 }, (_, i) => {
          const turn = ((i + 0.8 * hash3(seed + 9, i, 0, 0)) / 7) * 6.283 * 2,
            high = 0.55 + 0.4 * hash3(seed + 9, i, 1, 0),
            wide = Math.sqrt(1 - high * high);
          return [
            Math.cos(turn) * wide,
            i % 3 ? high : -high,
            Math.sin(turn) * wide,
            Math.max(
              wide * R * 0.96,
              (0.62 + 0.2 * hash3(seed + 9, i, 2, 0)) * up,
            ),
          ] as const;
        });
  /** The body: in the plane of the ships exactly the outline of the cells, above and below it a dome. */
  const lump: Field = (x, y, z) => {
    const S = outline(x, z),
      h = Math.min(0.94, Math.abs(y + lean * x + leanZ * z) / up),
      over = Math.max(0, Math.abs(y + lean * x + leanZ * z) - 0.94 * up),
      root = Math.sqrt(1 - h * h),
      inset = widest * (1 - root),
      slope = (widest * h) / (up * root),
      away = smooth(0, 0.3 * up, Math.abs(y));
    let v =
      S -
      inset -
      over * slope +
      away * 0.16 * widest * noise3(seed + 1, x / big, y / big, z / big);
    v /= Math.sqrt(1 + slope * slope);
    for (const [nx, ny, nz, far] of planes)
      v = softMin(v, far - nx * x - ny * y - nz * z, 0.03 * R);
    if (quarry) {
      const relief =
        quarry.top +
        1.7 * noise3(seed + 2, x / 13, 0, z / 13) +
        0.9 * noise3(seed + 3, x / 5, 0, z / 5);
      v = softMin(v, relief - y, 1.6);
    }
    return v;
  };
  const land =
      R >= LARGE_M && !quarry
        ? landscapeOf(seed, R, up, outline, lump)
        : undefined,
    body: Field = land ? (x, y, z) => land.body(x, y, z, lump(x, y, z)) : lump;
  // A cut shows two ores in their colours, the first one and the one there is most of; the first is the
  // strong one. Any other is there as a dull glint.
  const much = rock.veins.map(({ mask }) => {
      let cells = 0;
      for (let k = 0; k < mask.length; k++) cells += mask[k]!;
      return cells;
    }),
    second = much.indexOf(Math.max(...much.slice(1)), 1),
    shown = veins.map(({ ore }, i) => {
      if (!i) return { ...ore, wide: 1 };
      const [r, g, b] = ore.colour,
        grey = 0.3 * r + 0.55 * g + 0.15 * b,
        pure = i === second ? 0.6 : 0.15;
      return {
        ...ore,
        colour: [r, g, b].map(
          (c) => (grey + (c - grey) * pure) * 0.62,
        ) as unknown as RGB,
        glow: ore.glow * 0.3,
        out: -0.1,
        wide: i === second ? 0.62 : 0.4,
      };
    });
  /** Where it is going to break it opens: from the skin down, and ever wider. */
  let crack: Field | undefined;
  if (rock.cracks) {
    const { parts, far } = rock.cracks,
      count = Math.max(...Array.from(parts)),
      maps = Array.from({ length: count }, (_, i) =>
        distanceMap(
          Uint8Array.from(parts, (p) => (p === i + 1 ? 1 : 0)),
          n,
          R,
        ),
      ),
      wide = step * (0.35 + 0.5 * far),
      deep = R * (0.12 + 0.5 * far);
    crack = (x, y, z) => {
      let first = -Infinity,
        second = -Infinity;
      for (const map of maps) {
        const v = map(x, z);
        if (v > first) [second, first] = [first, v];
        else if (v > second) second = v;
      }
      const line =
        -second - wide + 0.7 * noise3(seed + 45, x / 1.7, y, z / 1.7);
      return line > 1.5 ? 1e3 : Math.max(line, body(x, y, z) - deep);
    };
  }
  /** Metres of rock between a place and the nearest cut. The walls of a cut lean back, so that light
   * and camera reach them. */
  const plainCut: Field = (x, y, z) => {
    if (!cutPlan) return 1e3;
    const inside = cutPlan(x, z);
    let wall =
      inside +
      (y < 0 ? Math.min(-0.5 * y, 0.16 * R, 2.6) : -Math.min(0.3 * y, 1.6));
    if (rock.pieceM)
      wall = Math.min(wall, 0.3 * rock.pieceM + 0.9 * inside - Math.abs(y));
    if (crack) wall = Math.min(wall, crack(x, y, z));
    if (!quarry) return wall;
    const floor =
      quarry.floor +
      0.9 * noise3(seed + 4, x / 7, 0, z / 7) +
      0.35 * noise3(seed + 5, x / 2, 0, z / 2) -
      y;
    return Math.max(wall, floor);
  };
  const unit = (2 * R) / n;
  const veinAt = (x: number, y: number, z: number) => {
    // A vein goes down through the rock a little aslant.
    const wide = Math.max(1, unit * 0.9),
      w = 0.6 * wide * noise3(seed + 6, x / (2 * wide), y / 2, z / (2 * wide)),
      tx = x + 0.3 * y + w,
      tz = z - 0.22 * y - 0.8 * w;
    let most = -Infinity,
      next = -Infinity;
    veinNow = -1;
    for (let i = 0; i < veins.length; i++) {
      const v = veins[i]!.at(tx, tz);
      if (v > most) [next, most, veinNow] = [most, v, i];
      else if (v > next) next = v;
    }
    apart = most - next;
    return most + 0.16 * noise3(seed + 7, x / 0.8, y / 0.8, z / 0.8);
  };
  let veinNow = -1,
    /** Metres by which the nearest vein is nearer than the next. */
    apart = 0;
  const stone = STONES[rock.host],
    first = veins[0]?.ore ?? ORES[rock.host],
    make = MAKERS[rock.look]({
      ...{ rock, stone, body, outline },
      ...{ ore: first, crack: cracks.near },
    }),
    /**
     * How wide the seams are at a place, 1 being the usual. Outside they hold only the first ore of a
     * rock, near the squares where it comes up. In a cut each ore shows where it lies.
     */
    outer = (x: number, y: number, z: number) =>
      onSkin
        ? 1.5 *
          smooth(-0.1 * R, 0.08 * R, onSkin(x, z)) *
          smooth(
            -0.32,
            0.3,
            noise3(
              seed + 8,
              x / (0.55 * cracks.long),
              y / (0.55 * cracks.long),
              z / (0.55 * cracks.long),
            ),
          )
        : 0,
    /** `deep`: metres under the old skin. Seams thin out where a cut begins and where two ores meet. */
    seams = (x: number, y: number, z: number, fresh: number, deep: number) => {
      if (!fresh) {
        veinNow = 0;
        return outer(x, y, z);
      }
      const v = veinAt(x, y, z),
        here = smooth(-1.2 * unit, 1.1 * unit, v),
        t = smooth(0.2, 0.08 * R + 0.8, deep),
        // The whole heart of a small rock is full of it, most of all where its ore lies.
        wide =
          (quarry ? 1.9 * here : 0.8 + 1.1 * here) *
          smooth(0, 1.3 * unit, apart) *
          shown[Math.max(0, veinNow)]!.wide;
      return veinNow > 0 ? wide * t : wide * t + outer(x, y, z) * (1 - t);
    };
  const skinField: Field = (x, y, z) => {
      const plain = body(x, y, z);
      if (plain < -make.slack) return plain;
      const v = make.body(x, y, z, plain);
      return v;
    },
    cutField: Field = (x, y, z) => make.cut(x, y, z, plainCut(x, y, z));
  const field: Field = whole
    ? skinField
    : (x, y, z) => {
        const cut = cutField(x, y, z);
        return cut < -2 ? cut : Math.min(cut, skinField(x, y, z));
      };
  const rough: Field = whole
      ? body
      : (x, y, z) => Math.min(body(x, y, z), plainCut(x, y, z)),
    slack = make.slack + 0.8,
    high = quarry ? quarry.top + 5 : up * 1.3 + make.slack,
    low =
      rock.above === undefined ? -up * 1.3 - make.slack : rock.above - 3 * step,
    edge = R * 1.03 + make.slack;
  return (part) => {
    const net = netOf(
        field,
        rough,
        slack,
        [-edge, low, -edge, edge, high, edge],
        step,
        part,
      ),
      { positions, normals } = net,
      count = positions.length / 3,
      colors = new Float32Array(count * 4),
      skin = new Float32Array(count * 4),
      vein = new Float32Array(count * 4),
      veinSkin = new Float32Array(count * 4),
      hot = new Float32Array(count),
      lines = new Float32Array(2 * count),
      p: Paint = { r: 0, g: 0, b: 0, glow: 0, metal: 0, rough: 1 };
    for (let i = 0; i < count; i++) {
      const [x, y, z] = [
          positions[3 * i]!,
          positions[3 * i + 1]!,
          positions[3 * i + 2]!,
        ],
        [a, b, c] = [normals[3 * i]!, normals[3 * i + 1]!, normals[3 * i + 2]!],
        deep = body(x, y, z),
        fresh = whole || cutField(x, y, z) > skinField(x, y, z) + 0.05 ? 0 : 1;
      [p.r, p.g, p.b] = stone.a;
      p.glow = 0;
      p.metal = stone.metal;
      p.rough = stone.rough;
      make.paint(x, y, z, deep, fresh, p);
      if (land && !fresh) mixTo(p, stone.fresh, 0.7 * land.fresh(x, y, z));
      // The vein itself is drawn in the shader, with an edge sharper than the triangles.
      skin.set([p.metal, p.rough, 0, seam], 4 * i);
      if (veins.length) {
        const wide = seams(x, y, z, fresh, deep),
          ore = shown[Math.max(0, veinNow)]!,
          [main, side] = cracks.lines(x, y, z);
        lines.set([main, side], 2 * i);
        vein.set([...ore.colour, wide], 4 * i);
        veinSkin.set([ore.metal, ore.rough, ore.glow, ore.out], 4 * i);
        skin[4 * i + 2] = cracks.side(main);
      }
      // How open a place is, and how sharp its edge: the shadows of the shape itself.
      let open = 0;
      for (const [far, share] of [
        [0.5, 0.3],
        [1.3, 0.35],
        [3, 0.35],
      ] as const) {
        const v = -field(x + a * far, y + b * far, z + c * far);
        open += share * clamp(v / far);
      }
      const r = 0.45,
        worn = clamp(1 - field(x - a * r, y - b * r, z - c * r) / (r * 0.78)),
        light = (0.24 + 0.76 * open) * (1 + 0.75 * worn);
      p.r *= light;
      p.g *= light;
      p.b *= light;
      for (let o = 0; o < 3; o++) vein[4 * i + o]! *= 0.45 + 0.55 * light;
      if (fresh && heat)
        hot[i] =
          clamp(heat(x, z) * 1.6 - 0.08 * Math.abs(y)) *
          clamp(0.75 + 0.8 * noise3(seed + 44, x / 0.8, y / 0.8, z / 0.8));
      colors.set([p.r, p.g, p.b, p.glow], 4 * i);
    }
    return { ...net, colors, skin, vein, veinSkin, lines, heat: hot };
  };
}
