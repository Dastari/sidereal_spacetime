/**
 * What an asteroid is made of, seen from above: a square grid of columns over its contact circle.
 * The picture is built from these columns and the server cuts, breaks and stops ships with the same
 * ones, so what a player sees is what is there.
 */
export type AsteroidShape =
  "boulder" | "cratered" | "ridge" | "binary" | "dumbbell" | "arch";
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

export function rockHash(seed: number, x: number, y: number) {
  let h = seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** What a pattern follows from: a number that everybody knows, or four words of a secret. */
export type RockKey = number | Uint32Array;
/** A number from 0 to 1 for a place, and for each of the things that one key decides. */
type Draw = (what: number, x: number, y: number) => number;
/** Every word goes into every draw, so nobody finds the key by trying one word after the other. */
export const drawFrom = (key: RockKey): Draw =>
  typeof key === "number"
    ? (what, x, y) => rockHash(key + what, x, y)
    : (what, x, y) => {
        let h = key[0]! ^ Math.imul(what, 0x9e3779b1);
        h = Math.imul(h ^ (h >>> 16), 0x7feb352d) ^ key[1]!;
        h ^= Math.imul(x, 0x85ebca77);
        h = Math.imul(h ^ (h >>> 15), 0x846ca68b) ^ key[2]!;
        h ^= Math.imul(y, 0xc2b2ae3d);
        h = Math.imul(h ^ (h >>> 16), 0x7feb352d) ^ key[3]!;
        h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
        return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
      };
export const rockNoise = (seed: number, x: number, y: number) =>
  noiseOf((_, i, j) => rockHash(seed, i, j), 0, x, y);
export function noiseOf(draw: Draw, what: number, x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  const u = x - i,
    v = y - j;
  const a = u * u * (3 - 2 * u),
    b = v * v * (3 - 2 * v);
  const row = (r: number) =>
    draw(what, i, r) * (1 - a) + draw(what, i + 1, r) * a;
  return (1 - b) * row(j) + b * row(j + 1) - 0.5;
}

export interface RockColumns {
  /** Columns along one side; each is `2 / n` of the radius wide. */
  readonly n: number;
  /** Cells above and below the middle plane. `high` is 0 where there is no rock. */
  readonly high: Int16Array;
  readonly low: Int16Array;
  readonly pit: Float32Array;
  readonly ore: Uint8Array;
  /** What the crack lines of the picture follow. */
  readonly grain: {
    phase: number;
    cos: number;
    sin: number;
    flatten: number;
  };
}
function grainOf(draw: Draw) {
  const phase = draw(0, 1, 2) * Math.PI * 2;
  return {
    ...{ phase, c: Math.cos(phase), s: Math.sin(phase) },
    flatten: 1.02 + draw(0, 9, 4) * 0.39,
  };
}
/** How a mineral lies in a rock seen from above, whatever form the rock has: per column 0 for none, 1 for
 * a vein and 2 for a pocket beside it. */
export function orePattern(key: RockKey, n: number, mineral: AsteroidMineral) {
  const draw = drawFrom(key),
    noise = (what: number, x: number, y: number) => noiseOf(draw, what, x, y),
    { phase, c, s, flatten } = grainOf(draw),
    unit = 2 / n;
  return (i: number, j: number): 0 | 1 | 2 => {
    if (mineral === "none") return 0;
    if (mineral === "titanium") {
      // Straight bars side by side along the grid, some of them broken off.
      const [along, across] = draw(0, 4, 21) < 0.5 ? [i, j] : [j, i],
        step = Math.max(3, Math.round(n / 4.7)),
        lane = Math.floor(across / step);
      return across % step < Math.max(1, Math.round(n / 15)) &&
        noise(21, (along / n) * 5 + 0.5, 9 * lane + 0.5) > -0.27
        ? 1
        : 0;
    }
    if (mineral === "silica") {
      // Rings about one heart like those of an agate, a cell of ore and two or more of rock.
      const heart = [
          0.43 + 0.14 * draw(0, 5, 21),
          0.62 - 0.1 * draw(0, 6, 21),
        ],
        step = Math.max(3, Math.round(n / 5.2)),
        r = Math.hypot(i + 0.5 - heart[0]! * n, j + 0.5 - heart[1]! * n);
      return Math.round(r + 0.12 * step) % step <
        Math.max(1, Math.round(n / 16)) && r < n * 0.46
        ? 1
        : 0;
    }
    if (mineral === "carbon") {
      // Beads in black rock, evenly spread, never two side by side.
      const step = Math.max(2, Math.round(n / 9)),
        row = Math.floor(j / step),
        aside = i + (row % 2) * Math.ceil(step / 2),
        size = n > 24 ? 2 : 1;
      return j % step < size &&
        aside % step < size &&
        draw(31, Math.floor(aside / step), row) > 0.22
        ? 1
        : 0;
    }
    const x = (i + 0.5) * unit - 1,
      y = (j + 0.5) * unit - 1,
      u = x * c - y * s,
      v = (y * c + x * s) * flatten,
      grit = noise(1, 8 * x, 8 * y),
      distance =
        v +
        0.23 * Math.sin(4.7 * u + phase) +
        0.25 * noise(3, 4 * u, 4 * v),
      branch = distance - 0.49 * Math.sin(2.95 * u - 0.3),
      width = mineral === "iron" ? Math.max(0.05, unit * 0.45) : 0.092;
    if (
      (mineral === "ice" && noise(15, 3 * u, 3 * v) > 0.263) ||
      (mineral === "copper" && noise(15, 4.4 * u, 4.4 * v) > 0.21)
    )
      return 2;
    return Math.abs(distance) < width + 0.08 * grit ||
      (u > 0.08 && Math.abs(branch) < 0.058)
      ? 1
      : 0;
  };
}
/** The whole rock, before anybody has touched it. Always the same for the same seed. */
export function rockColumns({
  seed,
  resolution: n,
  mineral = "none",
  shape = "boulder",
}: {
  seed: number;
  resolution: number;
  mineral?: AsteroidMineral;
  shape?: AsteroidShape;
}): RockColumns {
  const unit = 2 / n;
  const low = new Int16Array(n * n),
    high = new Int16Array(n * n);
  const pit = new Float32Array(n * n);
  const ore = new Uint8Array(n * n);
  const { phase, c, s, flatten } = grainOf(drawFrom(seed)),
    oreAt = orePattern(seed, n, mineral);
  const binary = shape === "binary" || shape === "dumbbell";
  const cratered = shape === "cratered";
  const craters = Array.from({ length: 6 }, (_, i) => {
    const angle = rockHash(seed, i, 12) * Math.PI * 2,
      d = rockHash(seed, i, 13) * 0.69;
    return {
      x: d * Math.cos(angle),
      y: d * Math.sin(angle),
      r: 0.075 + rockHash(seed, i, 14) * 0.18,
    };
  });
  if (cratered) {
    craters[0] = { x: 0.21, y: -0.22, r: 0.355 };
    craters[1] = { x: -0.39, y: 0.16, r: 0.21 };
    craters[2] = { x: 0.28, y: 0.39, r: 0.16 };
  }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * unit - 1,
        y = (j + 0.5) * unit - 1,
        k = j * n + i;
      if (Math.hypot(Math.abs(x) + unit / 2, Math.abs(y) + unit / 2) > 1.000001)
        continue;
      const u = x * c - y * s,
        v = (y * c + x * s) * flatten;
      const hills = rockNoise(seed, 2.7 * u, 2.7 * v),
        grit = rockNoise(seed + 1, 8 * x, 8 * y);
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
      const h =
        (binary ? 0.92 : 0.79) * Math.sqrt(Math.min(depth, 1 - x * x - y * y));
      // Short ledges break up the regular staircase on steep slopes.
      const ledge = rockNoise(seed + 24, x * 18, y * 18);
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
        Math.round((h + 0.2 * rockNoise(seed + 2, 5 * x, 5 * y)) / unit),
      );
      if (mineral !== "none") {
        const found = oreAt(i, j);
        if (found) {
          ore[k] = 1;
          if (mineral === "iron")
            high[k] = Math.max(1, high[k] - Math.ceil(0.037 * n));
          else if (
            mineral === "titanium" ||
            mineral === "silica" ||
            (mineral === "copper" && found === 2)
          )
            high[k] += Math.ceil(0.03 * n);
        }
      }
    }

  // A pair of distance sweeps caps the change in relief at the rim.
  for (const step of [1, -1]) {
    for (
      let k = step > 0 ? 0 : high.length - 1;
      k >= 0 && k < high.length;
      k += step
    ) {
      if (!high[k]) continue;
      const edge = rockHash(seed + 7, k, 0) < 0.4 ? 1 : 2;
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
  // Stray specks of the sampling step are not part of it.
  const seen = new Uint8Array(n * n);
  let best: number[] = [],
    most = 0;
  const parts: number[][] = [];
  for (let k = 0; k < high.length; k++) {
    if (!high[k] || seen[k]) continue;
    const cells: number[] = [k];
    seen[k] = 1;
    for (let i = 0; i < cells.length; i++)
      for (const next of beside(cells[i]!, n))
        if (high[next] && !seen[next]) {
          seen[next] = 1;
          cells.push(next);
        }
    parts.push(cells);
    const mass = cells.reduce((sum, k) => sum + high[k]! - low[k]!, 0);
    if (mass > most) [best, most] = [cells, mass];
  }
  for (const cells of parts)
    if (cells !== best) for (const k of cells) high[k] = low[k] = ore[k] = 0;
  return { n, high, low, pit, ore, grain: { phase, cos: c, sin: s, flatten } };
}
/** The cells that share a side with this one. Nothing hangs together by a corner. */
export function beside(k: number, n: number): number[] {
  const i = k % n,
    out: number[] = [];
  if (i > 0) out.push(k - 1);
  if (i < n - 1) out.push(k + 1);
  if (k >= n) out.push(k - n);
  if (k < n * (n - 1)) out.push(k + n);
  return out;
}
