import { clamp, hash3, noise3, smooth, softMin } from "./noise";
import { netOf, type Field, type Net } from "./net";
import { ORES, STONES, type RGB } from "./rock";
import type { AsteroidMineral } from "@sidereal/sim/rock-shape";

/**
 * A giant asteroid that ships fly into: a handmade place. Its outline, tunnels and caverns are written
 * down as a few circles, so the walls that stop a ship are the same for everybody and never change.
 * A proposal and a prototype: nothing in the game uses it.
 *
 * World metres from its middle. A `Hollow` is a string of circles; the space between two of them is
 * hollow as well.
 */
export interface Hollow {
  readonly at: readonly {
    x: number;
    y: number;
    /** Half of its width at the height of the ships. */
    r: number;
    /** Height of the ceiling and depth of the floor. */
    up: number;
    down: number;
  }[];
}
export interface CavePlan {
  seed: number;
  /** Rounded lumps that make up the outside. */
  body: readonly { x: number; y: number; r: number; tall: number }[];
  hollows: readonly Hollow[];
  /** Craters and dents of the outside. */
  dents: readonly { x: number; y: number; h: number; r: number }[];
  stone: AsteroidMineral;
  /** Veins in the walls that are only seen; what can be mined is a rock of its own. */
  seams: readonly {
    mineral: AsteroidMineral;
    x: number;
    y: number;
    r: number;
  }[];
  /** Metres above the plane of the ships where the upper part comes off. */
  cut: number;
}
export interface CavePart extends Net {
  colors: Float32Array;
  skin: Float32Array;
}
export interface Cave {
  /** Always drawn; seen from outside and from within. */
  lower: CavePart;
  /** Goes away while the player is inside. */
  upper: CavePart;
  /** More than 0 where a ship can be, in metres to the wall. */
  open(x: number, y: number): number;
}
const softMax = (a: number, b: number, k: number) => -softMin(-a, -b, k);

export function caveFields(plan: CavePlan) {
  const { seed } = plan;
  /** The outside alone, more than 0 in the rock. */
  const outer: Field = (x, h, z) => {
    let v = -Infinity;
    const y = -z,
      wx = 9 * noise3(seed + 1, x / 62, h / 62, z / 62),
      wy = 9 * noise3(seed + 2, x / 62, h / 62, z / 62);
    for (const b of plan.body) {
      const d = Math.hypot(
        (x + wx - b.x) / b.r,
        (y + wy - b.y) / b.r,
        h / (b.r * b.tall),
      );
      // Metres to the skin, about.
      const s = (1 - d) * b.r * Math.min(1, b.tall + 0.25);
      v = v === -Infinity ? s : softMax(v, s, 42);
    }
    for (const d of plan.dents) {
      const far = Math.hypot(x - d.x, y - d.y, h - d.h) / d.r;
      if (far < 1.4)
        v +=
          d.r *
          (0.12 * Math.exp(-(((far - 1.04) / 0.13) ** 2)) -
            0.42 * Math.max(0, 1 - far * far));
    }
    return v;
  };
  /** The hollow alone, more than 0 in the open. */
  const hollow: Field = (x, h, z) => {
    let v = -Infinity;
    const y = -z;
    for (const { at } of plan.hollows)
      for (let i = 0; i < at.length; i++) {
        const a = at[i]!,
          b = at[i + 1] ?? (at.length === 1 ? a : undefined);
        if (!b) break;
        const dx = b.x - a.x,
          dy = b.y - a.y,
          long = dx * dx + dy * dy,
          t = long ? clamp(((x - a.x) * dx + (y - a.y) * dy) / long) : 0,
          r = a.r + (b.r - a.r) * t,
          up = a.up + (b.up - a.up) * t,
          down = a.down + (b.down - a.down) * t,
          d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t),
          tall = h > 0 ? h / up : h / down,
          // Round overhead, flat underfoot.
          q =
            h > 0
              ? Math.hypot(d / r, tall)
              : Math.max(d / r + 0.32 * tall * tall, -tall);
        v = softMax(v, (1 - q) * Math.min(r, 1.3 * up), 9);
      }
    return v;
  };
  return { outer, hollow };
}

export function buildCave(
  plan: CavePlan,
  steps = { outside: 4.2, inside: 1.7 },
): Cave {
  const { seed, cut } = plan,
    { outer, hollow } = caveFields(plan),
    stone = STONES[plan.stone];
  /** Layers of hard and soft rock; they never stand out into the open where ships fly. */
  const lean = 0.22,
    turn = hash3(seed, 4, 4, 4) * 6.283,
    lx = Math.cos(turn) * Math.sin(lean),
    lz = Math.sin(turn) * Math.sin(lean),
    layer = (x: number, h: number, z: number, thick: number) =>
      (x * lx + h * Math.cos(lean) + z * lz) / thick +
      0.7 * noise3(seed + 3, x / 47, h / 47, z / 47) +
      100,
    hard = (t: number) => {
      const i = Math.floor(t),
        of = (j: number) => (j & 1 ? 0.6 : 0) + 0.4 * hash3(seed + 4, j, 0, 0),
        a = of(i);
      return a + (of(i + 1) - a) * smooth(0.78, 1, t - i);
    };
  const outside: Field = (x, h, z) => {
      const v = outer(x, h, z);
      if (v < -14 || v > 14) return v;
      return (
        v -
        6.5 * (1 - hard(layer(x, h, z, 13))) +
        2.6 * noise3(seed + 5, x / 17, h / 17, z / 17) +
        1.1 * noise3(seed + 6, x / 7, h / 7, z / 7)
      );
    },
    walls: Field = (x, h, z) => {
      const v = -hollow(x, h, z);
      if (v < -6 || v > 10) return v;
      const floor = smooth(-7, -11, h);
      return (
        v -
        // Ledges are cut into the rock, so that the way is never narrower than on the plan.
        2.7 * (1 - floor) * (1 - hard(layer(x, h, z, 5.2))) -
        0.9 * Math.abs(noise3(seed + 7, x / 9, h / 5, z / 9)) -
        0.5 * Math.abs(noise3(seed + 8, x / 3.1, h / 3.1, z / 3.1)) +
        floor * 1.4 * noise3(seed + 9, x / 6, 0, z / 6)
      );
    },
    rock: Field = (x, h, z) => Math.min(outside(x, h, z), walls(x, h, z));
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity,
    high = 0;
  for (const b of plan.body) {
    x0 = Math.min(x0, b.x - b.r - 16);
    x1 = Math.max(x1, b.x + b.r + 16);
    z0 = Math.min(z0, -b.y - b.r - 16);
    z1 = Math.max(z1, -b.y + b.r + 16);
    high = Math.max(high, b.r * b.tall + 18);
  }
  let ix0 = Infinity,
    ix1 = -Infinity,
    iz0 = Infinity,
    iz1 = -Infinity,
    ih = 0,
    il = 0;
  for (const { at } of plan.hollows)
    for (const c of at) {
      ix0 = Math.min(ix0, c.x - c.r - 8);
      ix1 = Math.max(ix1, c.x + c.r + 8);
      iz0 = Math.min(iz0, -c.y - c.r - 8);
      iz1 = Math.max(iz1, -c.y + c.r + 8);
      ih = Math.max(ih, c.up + 6);
      il = Math.max(il, c.down + 6);
    }
  const roughRock: Field = (x, h, z) =>
    Math.min(outer(x, h, z), -hollow(x, h, z));
  const paint = (net: Net, inside: boolean): CavePart => {
    const { positions: p, normals: q } = net,
      n = p.length / 3,
      colors = new Float32Array(4 * n),
      skin = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const [x, h, z] = [p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!],
        [a, b, c] = [q[3 * i]!, q[3 * i + 1]!, q[3 * i + 2]!],
        t = layer(x, h, z, inside ? 5.2 : 13),
        k = Math.floor(t),
        tone = clamp(
          (k & 1 ? 0.55 : 0.05) +
            0.45 * hash3(seed + 10, k, 0, 0) +
            0.22 * noise3(seed + 11, x / 21, h / 21, z / 21),
        );
      let rough = stone.rough,
        metal = stone.metal,
        glow = 0,
        colour: RGB = [0, 1, 2].map(
          (o) => stone.a[o]! + (stone.b[o]! - stone.a[o]!) * tone,
        ) as unknown as RGB;
      if (inside)
        colour = [0, 1, 2].map(
          (o) => colour[o]! * 0.8 + stone.fresh[o]! * 0.16,
        ) as unknown as RGB;
      let grain = 1;
      for (const s of plan.seams) {
        const d = 1 - Math.hypot(x - s.x, h * 1.6, -z - s.y) / s.r;
        if (d < 0) continue;
        const ridge = Math.abs(
            noise3(seed + 12, x / 11, h / 8, z / 11) +
              0.35 * noise3(seed + 13, x / 4, h / 4, z / 4),
          ),
          on = smooth(0.17, 0.09, ridge) * smooth(0, 0.35, d);
        if (!on) continue;
        const ore = ORES[s.mineral];
        colour = [0, 1, 2].map(
          (o) => colour[o]! + (ore.colour[o]! - colour[o]!) * on,
        ) as unknown as RGB;
        rough += (ore.rough - rough) * on;
        metal += (ore.metal - metal) * on;
        glow = Math.max(glow, ore.glow * on);
        grain = 1 - 0.7 * on;
      }
      let open = 0;
      for (const [far, share] of [
        [1.5, 0.3],
        [5, 0.35],
        [12, 0.35],
      ] as const) {
        const v = -rock(x + a * far, h + b * far, z + c * far);
        open += share * clamp((1.25 * v) / far);
      }
      const e = 1.3,
        worn = clamp(1 - rock(x - a * e, h - b * e, z - c * e) / (e * 0.8)),
        light = (0.22 + 0.78 * open) * (1 + 0.7 * worn);
      colors.set(
        [colour[0] * light, colour[1] * light, colour[2] * light, glow],
        4 * i,
      );
      skin.set([metal, rough, grain], 3 * i);
    }
    return { ...net, colors, skin };
  };
  /** One half: the skin of the outside with wide triangles, the walls within with small ones. */
  const half = (upper: boolean): CavePart => {
    const side: Field = upper ? (_x, h) => h - cut : (_x, h) => cut - h,
      low = upper ? cut - 2 : -high,
      top = upper ? high : cut + 2,
      shell = netOf(
        (x, h, z) => Math.min(outside(x, h, z), side(x, h, z)),
        (x, h, z) => Math.min(outer(x, h, z), side(x, h, z)),
        11,
        [x0, low, z0, x1, top, z1],
        steps.outside,
      ),
      within = netOf(
        (x, h, z) => Math.min(rock(x, h, z), side(x, h, z)),
        (x, h, z) => Math.min(roughRock(x, h, z), side(x, h, z)),
        9,
        [ix0, upper ? cut - 1 : -il, iz0, ix1, upper ? ih : cut + 1, iz1],
        steps.inside,
      ),
      keep = (net: Net, use: (x: number, h: number, z: number) => boolean) => {
        const { positions: p, indices } = net,
          out: number[] = [];
        for (let t = 0; t < indices.length; t += 3) {
          let x = 0,
            h = 0,
            z = 0;
          for (let o = 0; o < 3; o++) {
            const v = 3 * indices[t + o]!;
            x += p[v]! / 3;
            h += p[v + 1]! / 3;
            z += p[v + 2]! / 3;
          }
          if (use(x, h, z))
            out.push(indices[t]!, indices[t + 1]!, indices[t + 2]!);
        }
        return { ...net, indices: Uint32Array.from(out) };
      },
      /** The flat face where the two halves meet is not drawn: `caveCap` lies there. */
      flat = (h: number) => Math.abs(h - cut) < 0.03,
      a = paint(
        keep(shell, (x, h, z) => !flat(h) && hollow(x, h, z) < 1.5),
        false,
      ),
      b = paint(
        keep(
          within,
          (x, h, z) =>
            !flat(h) &&
            Math.abs(hollow(x, h, z)) < 9 &&
            outside(x, h, z) > -1.2 &&
            walls(x, h, z) < outside(x, h, z) + 1,
        ),
        true,
      ),
      n = a.positions.length / 3,
      join = (one: Float32Array, two: Float32Array) => {
        const all = new Float32Array(one.length + two.length);
        all.set(one);
        all.set(two, one.length);
        return all;
      },
      indices = new Uint32Array(a.indices.length + b.indices.length);
    indices.set(a.indices);
    b.indices.forEach((v, i) => (indices[a.indices.length + i] = v + n));
    return {
      positions: join(a.positions, b.positions),
      normals: join(a.normals, b.normals),
      colors: join(a.colors, b.colors),
      skin: join(a.skin, b.skin),
      indices,
      asked: a.asked + b.asked,
    };
  };
  return {
    lower: half(false),
    upper: half(true),
    open: (x, y) => Math.min(-walls(x, 0, -y), hollow(x, 0, -y) + 2),
  };
}

/** The black face of cut rock at the height where the upper part comes off: everything that is not open
 * lies under it, out to `reach` metres from the middle, so that nothing else is seen while inside. */
export function caveCap(plan: CavePlan, reach: number, step = 2.4) {
  const { hollow } = caveFields(plan),
    { cut } = plan,
    net = netOf(
      (x, h, z) =>
        Math.min(-hollow(x, cut, z) + 0.6, cut + 0.2 - h, h - cut + 3),
      (x, h, z) =>
        Math.min(-hollow(x, cut, z) + 0.6, cut + 0.2 - h, h - cut + 3),
      1,
      [-reach, cut - 1.2, -reach, reach, cut + 1.4, reach],
      step,
    );
  return net;
}
