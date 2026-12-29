/**
 * Draws the fine relief of every material and the marks of use, as the layers of one picture (#2969): slope
 * (r, g), height (b) and gloss (a, 0.5 = as the list says). All of it is worked out here, so there is nothing
 * to licence. Each layer tiles without a seam. It takes about half a minute, so the game gets files:
 *
 *   npx tsx scripts/surface-relief/draw.ts .runtime/relief.raw
 *   .tools/art/bin/python scripts/surface-relief/pack.py .runtime/relief.raw assets/runtime/surface/r001
 *
 * Another drawing needs another folder (r002), for browsers keep these files.
 */
import { writeFileSync } from "node:fs";
import {
  RELIEFS,
  type Relief,
} from "../../packages/content/src/surface-materials";
import {
  LAYERS,
  layerOf,
} from "../../packages/render/src/surface/relief-layers";

type Field = (u: number, v: number) => number;
const TAU = 2 * Math.PI,
  clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x),
  smooth = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
function dice(x: number, y: number, seed: number) {
  let h =
    Math.imul(x, 374761393) ^
    Math.imul(y, 668265263) ^
    Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const wrap = (i: number, n: number) => ((i % n) + n) % n;
/** Soft noise with `nx` by `ny` cells that joins up with itself, around 0.5. Slopes sit in the corners
 * instead of values, so no squares show. */
function noise(nx: number, ny: number, seed: number): Field {
  const turn = (p: number, q: number) =>
    TAU * dice(wrap(p, nx), wrap(q, ny), seed);
  return (u, v) => {
    const x = u * nx,
      y = v * ny,
      i = Math.floor(x),
      j = Math.floor(y),
      a = x - i,
      b = y - j,
      s = a * a * a * (a * (6 * a - 15) + 10),
      t = b * b * b * (b * (6 * b - 15) + 10),
      at = (p: number, q: number) => {
        const w = turn(i + p, j + q);
        return Math.cos(w) * (a - p) + Math.sin(w) * (b - q);
      };
    return (
      0.5 +
      0.7 *
        ((at(0, 0) * (1 - s) + at(1, 0) * s) * (1 - t) +
          (at(0, 1) * (1 - s) + at(1, 1) * s) * t)
    );
  };
}
/** Several of them, each finer and weaker. */
function cloud(
  n: number,
  octaves: number,
  seed: number,
  fall = 0.5,
  ny = n,
): Field {
  const parts = Array.from({ length: octaves }, (_, i) =>
      noise(n << i, ny << i, seed + i),
    ),
    all = parts.reduce((s, _, i) => s + fall ** i, 0);
  return (u, v) => parts.reduce((s, f, i) => s + f(u, v) * fall ** i, 0) / all;
}
/** Distances to the nearest and the second nearest of scattered points, in cells, and a number of the nearest. */
function cells(n: number, seed: number, jitter = 0.9) {
  return (u: number, v: number): [near: number, next: number, id: number] => {
    const x = u * n,
      y = v * n,
      i = Math.floor(x),
      j = Math.floor(y);
    let one = 9,
      two = 9,
      id = 0;
    for (let q = j - 1; q <= j + 1; q++)
      for (let p = i - 1; p <= i + 1; p++) {
        const a = wrap(p, n),
          b = wrap(q, n),
          dx = p + 0.5 + (dice(a, b, seed) - 0.5) * jitter - x,
          dy = q + 0.5 + (dice(a, b, seed + 7) - 0.5) * jitter - y,
          d = Math.hypot(dx, dy);
        if (d < one) {
          two = one;
          one = d;
          id = dice(a, b, seed + 13);
        } else if (d < two) two = d;
      }
    return [one, two, id];
  };
}
const near = (d: number) => d - Math.round(d);
interface Line {
  x: number;
  y: number;
  dx: number;
  dy: number;
  reach: number;
  wide: number;
  deep: number;
}
/** Straight lines. Towards its ends a line gets flatter, never narrower than a point of the picture: that would be dots. */
const strokes =
  (lines: readonly Line[]): Field =>
  (u, v) => {
    let most = 0;
    for (const l of lines) {
      const x = near(u - l.x),
        y = near(v - l.y),
        along = x * l.dx + y * l.dy;
      if (Math.abs(along) > l.reach) continue;
      const off = Math.abs(x * l.dy - y * l.dx);
      if (off < l.wide)
        most = Math.max(
          most,
          l.deep * (1 - (along / l.reach) ** 2) * (1 - off / l.wide),
        );
    }
    return most;
  };
/** `spread`: how far lines turn away from lying flat, in radians. */
function strokesOf(
  count: number,
  seed: number,
  long: number,
  spread: number,
  wide: number,
) {
  return strokes(
    Array.from({ length: count }, (_, i) => {
      const turn = (dice(i, 1, seed) - 0.5) * 2 * spread;
      return {
        ...{ x: dice(i, 3, seed), y: dice(i, 4, seed) },
        ...{ dx: Math.cos(turn), dy: Math.sin(turn) },
        reach: long * (0.3 + 0.7 * dice(i, 2, seed)),
        wide: 0.0031 + wide * dice(i, 5, seed) ** 3,
        deep: 0.35 + 0.65 * dice(i, 6, seed),
      };
    }),
  );
}
/** Hits: each one has one middle. Three pictures: the height (a bowl with a lip), how far inside the hit a
 * point lies, and the gouges that run away from the middle. The second one falls from the middle outwards and is
 * higher for hard hits, so the shader can say with one falling limit which hits are there and how large they are,
 * and finds the hole, the bare steel, the torn rim and the scorched ring in it. */
function blows(n: number, seed: number, sizes: readonly number[]) {
  const list = sizes.map((big, k) => {
      const points = 9 + Math.floor(5 * dice(k, 3, seed)),
        way = TAU * dice(k, 4, seed);
      return {
        // Spread over a grid with one free place in between, so that no two lie on each other.
        x: ((k * 2) % n) / n + (0.3 + 0.4 * dice(k, 1, seed)) / n,
        y:
          (Math.floor((k * 2) / n) % n) / n +
          (0.3 + 0.4 * dice(k, 2, seed)) / n,
        ...{ big, points, k },
        rays: Array.from({ length: 4 + Math.round(5 * big) }, (_, i) => {
          // Most of them follow the shot.
          const turn = way + (dice(i, k, seed + 5) - 0.5) * (i % 4 ? 1.5 : TAU);
          return {
            ...{ dx: Math.cos(turn), dy: Math.sin(turn) },
            long: big * (0.09 + 0.13 * dice(i, k, seed + 6)),
            wide: 0.0035 + 0.0035 * dice(i, k, seed + 7),
          };
        }),
      };
    }),
    rough = cloud(40, 3, seed + 11);
  /** The torn rim: sharp points of different length, 1 in the middle. */
  const rim = (k: number, points: number, turn: number) => {
    const at = (turn / TAU + 0.5) * points,
      i = Math.floor(at),
      t = at - i,
      out = (j: number) => dice(j % points, k, seed + 9),
      base = (j: number) => dice(j % points, k, seed + 8);
    return (
      0.86 +
      0.42 * out(i) * (t < 0.5 ? t * 2 : 2 - t * 2) +
      0.24 * (base(i) * (1 - t) + base(i + 1) * t - 0.5)
    );
  };
  return (u: number, v: number) => {
    let height = 0.7,
      inside = 0,
      gouge = 0;
    for (const b of list) {
      const x = near(u - b.x),
        y = near(v - b.y),
        reach = Math.hypot(x, y),
        // `big` 1 is a hit with a hole of ten centimetres.
        size = 0.055 * b.big + 0.012,
        d =
          // The hole in the middle is round, the rim is torn.
          reach /
            size /
            (1 +
              (rim(b.k, b.points, Math.atan2(y, x)) - 1) *
                Math.min(1, reach / size)) +
          0.34 * (rough(u, v) - 0.5);
      if (reach > 0.32) continue;
      const hard = 0.62 + 0.38 * b.big;
      height +=
        b.big *
        (0.34 * Math.exp(-(((d - 1.02) / 0.2) ** 2)) -
          0.75 * (1 - smooth(0.1, 0.95, d)));
      inside = Math.max(
        inside,
        hard * (d < 1 ? 1 - 0.5 * d : 0.5 * Math.max(0, 1 - (d - 1) / 1.9)),
      );
      for (const r of b.rays) {
        const along = x * r.dx + y * r.dy - size * 0.8,
          t = along / r.long;
        if (t < 0 || t > 1) continue;
        const off = Math.abs(x * r.dy - y * r.dx) / (r.wide * (1 - t) ** 0.7);
        gouge = Math.max(gouge, hard * (1 - smooth(0.35, 1, off)));
      }
    }
    return [height, inside, gouge] as const;
  };
}

interface Drawing {
  height: Field;
  /** -0.5 polished .. 0.5 matt against the list. */
  gloss?: (u: number, v: number, height: number) => number;
}
const cos = (x: number) => 0.5 + 0.5 * Math.cos(TAU * x);
/** A raised bar with sides that slope over `edge`; `x` is the distance from its middle. */
const bar = (x: number, half: number, edge: number) =>
  1 - smooth(half - edge, half, Math.abs(x));

function drawings(): Record<Relief, Drawing> {
  const peel = cloud(20, 2, 11),
    peelGloss = cloud(5, 4, 12),
    grain = cells(150, 21),
    grainSoft = cloud(48, 2, 22),
    lines = noise(5, 256, 31),
    lines2 = noise(11, 128, 32),
    long = noise(2, 60, 33),
    cast = cloud(34, 3, 41, 0.6),
    pits = cells(46, 42),
    treadWear = cloud(6, 4, 51),
    ribGrain = cloud(96, 1, 61),
    yarn = noise(256, 256, 71),
    loops = cells(84, 81, 0.6),
    tuft = cloud(7, 3, 82),
    creases = cells(44, 91),
    folds = cloud(9, 3, 92),
    tileTone = cells(3, 101),
    glaze = cloud(14, 3, 102),
    rocks = cloud(5, 6, 111, 0.55),
    chips = cells(13, 112),
    grit = noise(200, 200, 113),
    iceSoft = cloud(4, 4, 121),
    iceLines = cells(5, 122),
    warp = cloud(3, 3, 131),
    fibre = noise(6, 200, 132),
    leaves = cells(15, 141),
    veins = noise(80, 80, 142);
  return {
    // Hardly there: breaks the reflection the way real mouldings do, never seen as grain.
    moulded: { height: peel, gloss: (u, v) => (peelGloss(u, v) - 0.5) * 0.8 },
    grain: {
      height: (u, v) =>
        0.6 * smooth(0.05, 0.5, grain(u, v)[0]) + 0.4 * grainSoft(u, v),
    },
    brushed: {
      height: (u, v) =>
        0.5 * lines(u, v) + 0.35 * lines2(u, v) + 0.15 * long(u, v),
      gloss: (u, v) =>
        (lines(u, v) - 0.5) * 0.5 + (peelGloss(u, v) - 0.5) * 0.7,
    },
    cast: {
      height: (u, v) =>
        cast(u, v) - 0.35 * (1 - smooth(0.1, 0.32, pits(u, v)[0])),
      gloss: (_u, _v, h) => 0.35 - 0.5 * h,
    },
    // Lozenges that lie crosswise, as on a real grip plate.
    tread: {
      height(u, v) {
        const x = u * 8,
          y = v * 8,
          i = Math.floor(x),
          j = Math.floor(y),
          p = x - i - 0.5,
          q = y - j - 0.5,
          way = (i + j) & 1 ? 1 : -1,
          a = (p + way * q) * Math.SQRT1_2,
          b = (q - way * p) * Math.SQRT1_2,
          d = (a / 0.52) ** 2 + (b / 0.15) ** 2 + 0.25 * Math.abs(a / 0.52);
        return 0.1 * peel(u, v) + 0.9 * (1 - smooth(0.6, 1.05, d));
      },
      gloss: (u, v, h) =>
        (h > 0.6 ? -0.3 : 0.12) + (treadWear(u, v) - 0.5) * 0.6,
    },
    grating: {
      height(u, v) {
        const x = u * 10,
          y = v * 5;
        return Math.max(
          bar(x - Math.round(x), 0.17, 0.05),
          0.86 * bar(y - Math.round(y), 0.09, 0.035),
        );
      },
      gloss: (u, v, h) =>
        (h > 0.5 ? -0.1 : 0.4) + (treadWear(u, v) - 0.5) * 0.4,
    },
    ribs: {
      height: (u, v) => {
        const x = v * 14;
        return (
          0.94 * bar(x - Math.round(x), 0.36, 0.16) + 0.06 * ribGrain(u, v)
        );
      },
      gloss: (u, v, h) => (peelGloss(u, v) - 0.5) * 0.5 - 0.1 * h,
    },
    weave: {
      height(u, v) {
        const x = u * 32,
          y = v * 32,
          over = (Math.floor(x) + Math.floor(y)) & 1,
          p = x - Math.floor(x) - 0.5,
          q = y - Math.floor(y) - 0.5,
          a = Math.sqrt(1 - (over ? p : q) ** 2 * 3.6),
          b = 0.72 + 0.28 * Math.cos((over ? q : p) * Math.PI);
        return 0.85 * a * b + 0.15 * yarn(u, v);
      },
    },
    pile: {
      height: (u, v) => {
        const [d, , id] = loops(u, v);
        return (1 - smooth(0, 0.7, d)) * (0.65 + 0.35 * id);
      },
      gloss: (u, v) => (tuft(u, v) - 0.5) * 0.4,
    },
    hide: {
      height: (u, v) => {
        const [a, b] = creases(u, v);
        return 0.75 * smooth(0.02, 0.4, b - a) + 0.25 * folds(u, v);
      },
      gloss: (u, v, h) => 0.3 - 0.45 * h + (folds(u, v) - 0.5) * 0.4,
    },
    twill: {
      height(u, v) {
        const x = Math.floor(u * 32),
          y = Math.floor(v * 32),
          over = wrap(x + y, 4) < 2,
          p = (over ? u : v) * 32,
          c = p - Math.floor(p) - 0.5;
        return (over ? 0.62 : 0.5) + 0.35 * Math.sqrt(1 - 3.4 * c * c);
      },
      gloss: (u, v) =>
        wrap(Math.floor(u * 32) + Math.floor(v * 32), 4) < 2 ? -0.2 : 0.2,
    },
    tiles: {
      height(u, v) {
        const y = v * 4,
          x = u * 4 + (Math.floor(y) & 1) * 0.5,
          p = 0.5 - Math.abs(x - Math.floor(x) - 0.5),
          q = 0.5 - Math.abs(y - Math.floor(y) - 0.5);
        return (
          smooth(0.012, 0.05, Math.min(p, q)) * (0.94 + 0.06 * glaze(u, v))
        );
      },
      gloss: (u, v, h) => (h < 0.5 ? 0.5 : (tileTone(u, v)[2] - 0.5) * 0.25),
    },
    stone: {
      height: (u, v) => {
        const [a, b, id] = chips(u, v);
        return (
          0.55 * rocks(u, v) +
          0.3 * (0.5 + 0.5 * id) * smooth(0, 0.25, b - a) +
          0.15 * grit(u, v)
        );
      },
    },
    ice: {
      height: (u, v) => {
        const [a, b] = iceLines(u + 0.02 * iceSoft(u, v), v);
        return 0.8 * iceSoft(u, v) + 0.2 * smooth(0, 0.03, b - a);
      },
      gloss: (u, v) => (iceSoft(u, v) - 0.5) * 0.9,
    },
    board: {
      height: (u, v) => {
        const bend = Math.sin(TAU * u) * 0.02 + 0.05 * warp(u, v);
        return 0.5 * fibre(u, v + bend) + 0.5 * cos(9 * v + 1.4 * warp(u, v));
      },
    },
    leaf: {
      height: (u, v) => {
        const [a, b, id] = leaves(u, v);
        return (
          smooth(0, 0.3, b - a) * (0.5 + 0.5 * id) * (0.85 + 0.15 * veins(u, v))
        );
      },
    },
  };
}

/** Spreads the values evenly, so that a mark with limit 0.8 covers a fifth of the surface. */
function even(values: Float32Array) {
  const bins = new Uint32Array(4097);
  let low = Infinity,
    high = -Infinity;
  for (const x of values) {
    low = Math.min(low, x);
    high = Math.max(high, x);
  }
  const scale = 4096 / (high - low || 1);
  for (const x of values) bins[Math.floor((x - low) * scale)]!++;
  for (let i = 1; i < bins.length; i++) bins[i]! += bins[i - 1]!;
  for (let i = 0; i < values.length; i++)
    values[i] = bins[Math.floor((values[i]! - low) * scale)]! / values.length;
  return values;
}

/** All layers, one after the other, four bytes a point. */
export function reliefLayers(size = 512) {
  const out = new Uint8Array(size * size * 4 * LAYERS.length),
    fill = (f: Field) => {
      const values = new Float32Array(size * size);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          values[y * size + x] = f((x + 0.5) / size, (y + 0.5) / size);
      return values;
    },
    put = (layer: number, channel: number, values: Float32Array) => {
      const at = layer * size * size * 4 + channel;
      for (let i = 0; i < values.length; i++)
        out[at + 4 * i] = Math.round(255 * clamp(values[i]!));
    },
    /** The slope of a height, 1 where it is steeper than all but a hundredth of the layer. */
    slopes = (layer: number, h: Float32Array) => {
      const dx = new Float32Array(h.length),
        dy = new Float32Array(h.length);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const i = y * size + x;
          dx[i] =
            h[y * size + ((x + 1) % size)]! -
            h[y * size + ((x + size - 1) % size)]!;
          dy[i] =
            h[((y + 1) % size) * size + x]! -
            h[((y + size - 1) % size) * size + x]!;
        }
      const steep = Float32Array.from(dx, (v, i) =>
          Math.hypot(v, dy[i]!),
        ).sort(),
        full = Math.max(steep[Math.floor(steep.length * 0.985)]!, 1e-5);
      put(
        layer,
        0,
        dx.map((v) => 0.5 + (0.5 * v) / full),
      );
      put(
        layer,
        1,
        dy.map((v) => 0.5 + (0.5 * v) / full),
      );
    };
  const all = drawings();
  RELIEFS.forEach((name, layer) => {
    const { height, gloss } = all[name],
      h = fill(height);
    let low = Infinity,
      high = -Infinity;
    for (const v of h) {
      low = Math.min(low, v);
      high = Math.max(high, v);
    }
    for (let i = 0; i < h.length; i++) h[i] = (h[i]! - low) / (high - low || 1);
    slopes(layer, h);
    put(layer, 2, h);
    put(
      layer,
      3,
      h.map((v, i) =>
        gloss
          ? 0.5 +
            gloss(
              ((i % size) + 0.5) / size,
              (Math.floor(i / size) + 0.5) / size,
              v,
            )
          : 0.5 + 0.3 * (0.5 - v),
      ),
    );
  });

  // Where things happen: broad patches, fine patches, runs downwards, flakes with sharp edges.
  const flake = cells(26, 201),
    broad = cloud(4, 5, 202, 0.55),
    masks = layerOf("masks");
  put(masks, 0, even(fill(broad)));
  put(masks, 1, even(fill(cloud(24, 4, 203, 0.65))));
  const runs = cloud(34, 2, 204, 0.5, 2),
    runBreak = cloud(5, 2, 205);
  put(
    masks,
    2,
    even(fill((u, v) => 0.72 * runs(u, v) + 0.28 * runBreak(u, v))),
  );
  const chipCloud = cloud(9, 5, 206, 0.62);
  put(
    masks,
    3,
    even(fill((u, v) => chipCloud(u, v) + 0.22 * (flake(u, v)[2] - 0.5))),
  );

  // r, g: slope of the bowl and its lip; b: how far inside a hit; a: gouges. See `blows`.
  const damage = layerOf("damage"),
    blow = blows(3, 211, [1, 0.3, 0.55, 0.16, 0.4]),
    struck = [0, 1, 2].map(() => new Float32Array(size * size));
  for (let i = 0; i < size * size; i++)
    blow(
      ((i % size) + 0.5) / size,
      (Math.floor(i / size) + 0.5) / size,
    ).forEach((x, k) => (struck[k]![i] = x));
  slopes(damage, struck[0]!);
  put(damage, 2, struck[1]!);
  put(damage, 3, struck[2]!);

  // What use leaves behind. r: long marks that lie flat, of boots and carts; g: short fine scratches of every
  // direction; b: smears of hands; a: fine flakes of paint along an edge.
  const marks = layerOf("marks");
  put(marks, 0, fill(strokesOf(70, 241, 0.16, 0.1, 0.004)));
  put(marks, 1, fill(strokesOf(260, 242, 0.035, 1.6, 0.0006)));
  put(marks, 2, even(fill(cloud(7, 4, 243, 0.6))));
  put(marks, 3, even(fill(cloud(30, 3, 244, 0.7))));

  const rust = layerOf("rust"),
    crust = cloud(16, 5, 221, 0.66),
    scale = cells(40, 222),
    crusty = fill(
      (u, v) =>
        crust(u, v) + 0.18 * smooth(0, 0.4, scale(u, v)[1] - scale(u, v)[0]),
    );
  slopes(rust, crusty);
  put(rust, 2, even(crusty.slice()));
  put(rust, 3, even(fill(cloud(7, 5, 223, 0.6))));

  const water = layerOf("water"),
    big = cells(13, 231, 0.95),
    small = cells(37, 232, 0.95),
    drop = ([d, , id]: [number, number, number], most: number, min: number) =>
      id < min
        ? 0
        : Math.sqrt(Math.max(0, 1 - (d / (most * (0.45 + 0.55 * id))) ** 2)),
    drops = fill((u, v) =>
      Math.max(
        drop(big(u, v), 0.36, 0.35),
        0.55 * drop(small(u, v), 0.34, 0.3),
      ),
    );
  slopes(water, drops);
  put(water, 2, drops);
  put(water, 3, even(fill(cloud(6, 3, 233))));
  return out;
}

if (process.argv[1]?.endsWith("surface-relief/draw.ts"))
  writeFileSync(process.argv[2]!, reliefLayers());
