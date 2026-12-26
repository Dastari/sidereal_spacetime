import {
  cells3,
  clamp,
  hash3,
  newCell,
  noise3,
  smooth,
  softMin,
} from "./noise";
import { netOf, type Field, type Net } from "./net";
import { cracksOf, ORES, STONES, type RGB, type RockSkin } from "./rock";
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
export type CavePart = RockSkin;
export interface Cave {
  /** The outside below the cut; not drawn while the player is inside. */
  lower: CavePart;
  /** The outside over the cut, and the ceilings; both go away while the player is inside. */
  upper: CavePart;
  ceiling: CavePart;
  /** Walls and floor within. */
  inside: CavePart;
  /** Edge of the cut, only while the upper part is off. */
  cut: CavePart;
  /** Black beside the edge, over what the walls hide below it. */
  behind: CavePart;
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
  const cell = newCell();
  /** The hollow alone, more than 0 in the open. */
  const hollow: Field = (x, h, z) => {
    let v = -Infinity;
    const y = -z,
      ripple = 0.16 * noise3(seed + 14, x / 23, h / 40, z / 23);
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
          d = Math.hypot(x - a.x - dx * t, y - a.y - dy * t);
        if (d > r + 40) {
          v = softMax(v, r - d, 9);
          continue;
        }
        // Round overhead; underfoot down in ledges to a flat floor.
        const deep = 3 * clamp(-h / down + (h < 0 ? ripple : 0), 0, 0.999),
          ledge = Math.floor(deep),
          stair = (ledge + smooth(0.62, 1, deep - ledge)) / 3;
        v = softMax(
          v,
          h > 0
            ? (1 - Math.hypot(d / r, h / up)) * Math.min(r, 1.3 * up)
            : Math.min(
                r * (1 - (0.62 - Math.min(0.22, r / 400)) * stair) - d,
                down + h,
              ),
          h > -4 ? 9 : 4,
        );
      }
    // Bays and spurs. They only take rock away, so the way is never narrower than on the plan.
    if (v > -14 && v < 10) {
      cells3(seed + 15, x / 21, 0.5, z / 21, cell);
      const bay = smooth(0, 0.55, cell.second - cell.first) * (0.4 + cell.id);
      cells3(seed + 16, x / 8, h / 16, z / 8, cell);
      v +=
        smooth(-13, -5, v) *
        (5.5 * bay + 1.5 * smooth(0, 0.5, cell.second - cell.first)) *
        smooth(-16, -9, h);
    }
    return v;
  };
  return { outer, hollow };
}

export function buildCave(
  plan: CavePlan,
  steps = { outside: 4.2, inside: 1.7, ceiling: 3.6 },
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
    /** `from`: where in a layer the step to the next one begins; never shorter than a triangle. */
    hard = (t: number, from: number) => {
      const i = Math.floor(t),
        of = (j: number) => (j & 1 ? 0.6 : 0) + 0.4 * hash3(seed + 4, j, 0, 0),
        a = of(i);
      return a + (of(i + 1) - a) * smooth(from, 1, t - i);
    };
  const pock = newCell(),
    /** Small craters all over. */
    pocks = (x: number, h: number, z: number) => {
      let v = 0;
      for (const [size, deep] of [
        [46, 5.5],
        [21, 2.6],
      ] as const) {
        cells3(seed + size, x / size, h / size, z / size, pock);
        const r = 0.16 + 0.26 * pock.id,
          d = pock.first / r;
        if (d < 1.5)
          v +=
            deep *
            (r / 0.42) *
            (1.5 * Math.max(0, 1 - d * d) -
              0.5 * Math.exp(-(((d - 1.1) / 0.17) ** 2)));
      }
      return v;
    };
  const outside: Field = (x, h, z) => {
      const v = outer(x, h, z);
      if (v < -14 || v > 14) return v;
      return (
        v -
        6.5 * (1 - hard(layer(x, h, z, 13), 0.42)) +
        2.6 * noise3(seed + 5, x / 17, h / 17, z / 17) +
        1.1 * noise3(seed + 6, x / 7, h / 7, z / 7) -
        pocks(x, h, z)
      );
    },
    cell = newCell(),
    /** Boulders and dust on the floor. */
    rubble = (x: number, z: number) => {
      cells3(seed + 9, x / 7.5, 0, z / 7.5, cell);
      const big = cell.id;
      return (
        1.6 * noise3(seed + 9, x / 14, 0, z / 14) +
        (big > 0.45
          ? 5.5 * big * Math.sqrt(Math.max(0, 0.42 - cell.first * cell.first))
          : 0)
      );
    },
    walls: Field = (x, h, z) => {
      const v = -hollow(x, h, z);
      if (v < -6 || v > 10) return v;
      const floor = smooth(-7, -11, h);
      return (
        v -
        // Ledges are cut into the rock, so that the way is never narrower than on the plan.
        2.7 * (1 - floor) * (1 - hard(layer(x, h, z, 5.2), 0.68)) -
        0.9 * Math.abs(noise3(seed + 7, x / 9, h / 5, z / 9)) -
        0.5 * Math.abs(noise3(seed + 8, x / 3.1, h / 3.1, z / 3.1)) +
        floor * rubble(x, z)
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
      ix0 = Math.min(ix0, c.x - c.r - 15);
      ix1 = Math.max(ix1, c.x + c.r + 15);
      iz0 = Math.min(iz0, -c.y - c.r - 15);
      iz1 = Math.max(iz1, -c.y + c.r + 15);
      ih = Math.max(ih, c.up + 6);
      il = Math.max(il, c.down + 6);
    }
  const roughRock: Field = (x, h, z) =>
    Math.min(outer(x, h, z), -hollow(x, h, z));
  const cracks = cracksOf(seed + 60, 62);
  const paint = (net: Net, inside: boolean): CavePart => {
    const { positions: p, normals: q } = net,
      n = p.length / 3,
      colors = new Float32Array(4 * n),
      skin = new Float32Array(4 * n),
      vein = new Float32Array(4 * n),
      veinSkin = new Float32Array(4 * n),
      lines = new Float32Array(2 * n);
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
      let colour: RGB = [0, 1, 2].map(
        (o) => stone.a[o]! + (stone.b[o]! - stone.a[o]!) * tone,
      ) as unknown as RGB;
      const ground = inside && b > 0.6 ? smooth(-9, -13, h) : 0;
      if (!inside) {
        const patch = 0.5 + 0.5 * noise3(seed + 20, x / 70, h / 70, z / 70),
          shade = (0.55 + 0.75 * patch) * (b > 0.75 ? 0.82 : 1.12);
        colour = [0, 1, 2].map((o) => colour[o]! * shade) as unknown as RGB;
      }
      if (ground) {
        const dust = clamp(
          0.4 +
            0.5 * noise3(seed + 17, x / 26, 0, z / 26) +
            0.3 * noise3(seed + 18, x / 7, 0, z / 7),
        );
        colour = [0, 1, 2].map(
          (o) =>
            colour[o]! +
            ((stone.a[o]! + (stone.b[o]! - stone.a[o]!) * dust) * 0.7 -
              colour[o]!) *
              ground,
        ) as unknown as RGB;
      }
      if (inside)
        colour = [0, 1, 2].map(
          (o) => colour[o]! * 0.8 + stone.fresh[o]! * 0.16,
        ) as unknown as RGB;
      for (const s of plan.seams) {
        const d = 1 - Math.hypot(x - s.x, h * 1.6, -z - s.y) / s.r;
        if (d < 0) continue;
        const away =
          d * s.r * 0.4 + 5 * noise3(seed + 12, x / 17, h / 12, z / 17);
        const wide = 1.7 * smooth(-2, 6, away);
        if (wide <= vein[4 * i + 3]!) continue;
        const ore = ORES[s.mineral];
        vein.set([...ore.colour, wide], 4 * i);
        veinSkin.set([ore.metal, ore.rough, ore.glow, ore.out], 4 * i);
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
        [colour[0] * light, colour[1] * light, colour[2] * light, 0],
        4 * i,
      );
      const [main, side] = cracks.lines(x, h, z);
      lines.set([main, side], 2 * i);
      skin.set([stone.metal, stone.rough, cracks.side(main), 0.8], 4 * i);
      for (let o = 0; o < 3; o++) vein[4 * i + o]! *= 0.45 + 0.55 * light;
    }
    return {
      ...net,
      ...{ colors, skin, vein, veinSkin, lines },
      heat: new Float32Array(n),
    };
  };
  /** The skin of the outside with wide triangles, the walls within with small ones. Both are made
   * once and then cut along lines, so that the halves meet without a gap. */
  const shell = clip(
      netOf(outside, outer, 36, [x0, -high, z0, x1, high, z1], steps.outside),
      (x, h, z) => walls(x, h, z) + 0.15,
    ),
    /** Under the outside, up to where the hollow comes out of it. */
    under: Field = (x, h, z) => outside(x, h, z) - walls(x, h, z) + 0.3,
    open: Field = (x, h, z) => -hollow(x, h, z),
    within = clip(
      netOf(walls, open, 17, [ix0, -il, iz0, ix1, cut + 1, iz1], steps.inside),
      under,
    ),
    // Ceilings are only seen through the entrance.
    over = clip(
      netOf(walls, open, 17, [ix0, cut - 5, iz0, ix1, ih, iz1], steps.ceiling),
      under,
    ),
    above: Field = (_x, h) => h - cut,
    below: Field = (_x, h) => cut - h;
  return {
    lower: paint(clip(shell, below), false),
    inside: paint(clip(within, below), true),
    upper: paint(clip(shell, above), false),
    ceiling: paint(clip(over, above), true),
    cut: caveCut(plan, walls),
    // A little lower than the edge, or the two would flicker into each other.
    behind: paint(
      clip(
        sheetOf([ix0 - 20, iz0 - 20, ix1 + 20, iz1 + 20], cut - 0.35, walls),
        // The walls lean out by a few metres; farther away nothing lies below.
        (x, h, z) => Math.min(outside(x, h, z), 12 - walls(x, h, z)),
      ),
      true,
    ),
    open: (x, y) => Math.min(-walls(x, 0, -y), hollow(x, 0, -y) + 2),
  };
}
/** What lies where `keep` is more than 0; triangles on the line are cut there. */
function clip(net: Net, keep: Field): Net {
  const { positions: p, normals: q } = net,
    n = p.length / 3,
    value = new Float32Array(n),
    points: number[] = [],
    ways: number[] = [],
    indices: number[] = [],
    made = new Map<number, number>();
  for (let i = 0; i < n; i++)
    value[i] = keep(p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!);
  const old = (i: number) => {
      let to = made.get(-1 - i);
      if (to === undefined) {
        made.set(-1 - i, (to = points.length / 3));
        for (let o = 0; o < 3; o++) {
          points.push(p[3 * i + o]!);
          ways.push(q[3 * i + o]!);
        }
      }
      return to;
    },
    between = (i: number, j: number) => {
      const [a, b] = i < j ? [i, j] : [j, i];
      let to = made.get(a * n + b);
      if (to === undefined) {
        made.set(a * n + b, (to = points.length / 3));
        const t = value[a]! / (value[a]! - value[b]!);
        for (let o = 0; o < 3; o++) {
          points.push(p[3 * a + o]! + (p[3 * b + o]! - p[3 * a + o]!) * t);
          ways.push(q[3 * a + o]! + (q[3 * b + o]! - q[3 * a + o]!) * t);
        }
      }
      return to;
    };
  for (let t = 0; t < net.indices.length; t += 3) {
    const around: number[] = [];
    for (let o = 0; o < 3; o++) {
      const i = net.indices[t + o]!,
        j = net.indices[t + ((o + 1) % 3)]!;
      if (value[i]! > 0) around.push(old(i));
      if (value[i]! > 0 !== value[j]! > 0) around.push(between(i, j));
    }
    for (let o = 2; o < around.length; o++)
      indices.push(around[0]!, around[o - 1]!, around[o]!);
  }
  return {
    positions: Float32Array.from(points),
    normals: Float32Array.from(ways),
    indices: Uint32Array.from(indices),
    asked: net.asked + n,
  };
}

/** The line where the open and the rock meet at a height: the walls that stop a ship (at 0), and the
 * edge that is seen where the upper part is off. Points in world metres, rock on the left; `rock` says
 * for each how far it is to the next open place on that side. */
export function caveEdge(
  plan: CavePlan,
  height: number,
  step = 1.6,
  walls?: Field,
) {
  const { outer, hollow } = caveFields(plan),
    f = (x: number, y: number) =>
      walls ? -walls(x, height, -y) : hollow(x, height, -y),
    cells = new Map<string, [number, number]>(),
    lines: { at: [number, number][]; closed: boolean }[] = [];
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const { at } of plan.hollows)
    for (const c of at) {
      x0 = Math.min(x0, c.x - c.r - 12);
      x1 = Math.max(x1, c.x + c.r + 12);
      y0 = Math.min(y0, c.y - c.r - 12);
      y1 = Math.max(y1, c.y + c.r + 12);
    }
  const nx = Math.ceil((x1 - x0) / step) + 1,
    ny = Math.ceil((y1 - y0) / step) + 1,
    v = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      v[j * nx + i] = f(x0 + i * step, y0 + j * step);
  // From edge to edge of the grid; the name of an edge is its lower corner and its way.
  const cross = (i: number, j: number, up: boolean): [number, number] => {
      const a = v[j * nx + i]!,
        b = v[up ? (j + 1) * nx + i : j * nx + i + 1]!,
        t = a / (a - b);
      return [x0 + (i + (up ? 0 : t)) * step, y0 + (j + (up ? t : 0)) * step];
    },
    next = new Map<string, string>(),
    name = (i: number, j: number, up: boolean) => `${i},${j},${up ? 1 : 0}`;
  for (let j = 0; j + 1 < ny; j++)
    for (let i = 0; i + 1 < nx; i++) {
      const open = [
          v[j * nx + i]! > 0,
          v[j * nx + i + 1]! > 0,
          v[(j + 1) * nx + i + 1]! > 0,
          v[(j + 1) * nx + i]! > 0,
        ],
        edges: [number, number, boolean][] = [
          [i, j, false],
          [i + 1, j, true],
          [i, j + 1, false],
          [i, j, true],
        ],
        into: number[] = [],
        out: number[] = [];
      for (let e = 0; e < 4; e++) {
        const a = open[e]!,
          b = open[(e + 1) % 4]!;
        if (a && !b) into.push(e);
        if (!a && b) out.push(e);
      }
      into.forEach((e, k) => {
        const a = edges[out[k]!]!,
          b = edges[e]!,
          from = name(...b),
          to = name(...a);
        cells.set(from, cross(...b));
        cells.set(to, cross(...a));
        next.set(from, to);
      });
    }
  while (next.size) {
    const first = next.keys().next().value!,
      at: [number, number][] = [];
    let now: string | undefined = first;
    while (now && next.has(now)) {
      at.push(cells.get(now)!);
      const to: string = next.get(now)!;
      next.delete(now);
      now = to;
    }
    if (at.length > 6) lines.push({ at, closed: now === first });
  }
  return lines.flatMap(({ at, closed }) => {
    const n = at.length,
      sides = at.map((_, i) => {
        const a = at[closed ? (i + n - 2) % n : Math.max(0, i - 2)]!,
          b = at[closed ? (i + 2) % n : Math.min(n - 1, i + 2)]!,
          long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[1] - a[1]) / long, -(b[0] - a[0]) / long] as const;
      });
    // Away from the open: all along a line that is the same side of it.
    let away = 0;
    at.forEach(([x, y], i) => {
      const [u, v] = sides[i]!;
      away += f(x + u, y + v) < f(x - u, y - v) ? 1 : -1;
    });
    // A pillar has rock inside its line. A bubble that nobody can reach has it outside, and is no wall.
    if (n <= 40) {
      let inward = 0;
      const mx = at.reduce((sum, [x]) => sum + x, 0) / n,
        my = at.reduce((sum, [, y]) => sum + y, 0) / n;
      at.forEach(([x, y], i) => {
        inward += ((mx - x) * sides[i]![0] + (my - y) * sides[i]![1]) * away;
      });
      if (inward <= 0) return [];
    }
    return {
      closed,
      at: at.map(([x, y], i) => {
        const nx = sides[i]![0] * Math.sign(away || 1),
          ny = sides[i]![1] * Math.sign(away || 1);
        let rock = 1;
        while (rock < 90 && f(x + nx * rock, y + ny * rock) < 0) rock += 0.75;
        return {
          ...{ x, y, nx, ny, rock },
          // In space before the entrance there is no wall.
          wall: outer(x, height, -y) > 0,
        };
      }),
    };
  });
}

/** The clean edge of the cut rock and the black behind it, for as long as the upper part is off. */
export function caveCut(plan: CavePlan, walls?: Field) {
  const { cut } = plan,
    positions: number[] = [],
    normals: number[] = [],
    colors: number[] = [],
    skin: number[] = [],
    indices: number[] = [],
    fresh = STONES[plan.stone].fresh,
    // Out from the open: metres, height over the cut, light of the rock there, normal upwards.
    rings = [
      [0, -0.9, 0.5, 0.2],
      [0.25, -0.12, 1.5, 0.7],
      [0.6, 0, 1.7, 1],
      [1.5, 0, 1.1, 1],
    ] as const;
  for (const { at, closed } of caveEdge(plan, cut, 1.6, walls)) {
    const base = positions.length / 3,
      n = at.length,
      R = rings.length;
    for (const p of at)
      for (const [out, up, light, tilt] of rings) {
        const far = Math.min(out, p.rock * 0.45),
          flat = Math.sqrt(1 - tilt * tilt);
        positions.push(p.x + p.nx * far, cut + up, -(p.y + p.ny * far));
        normals.push(-p.nx * flat, tilt, p.ny * flat);
        colors.push(
          fresh[0] * light,
          fresh[1] * light,
          fresh[2] * light,
          // The edge is seen in the dark as well: one steers by it.
          0.55 * light,
        );
        skin.push(0, 0.6, 1, 0);
      }
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      if (!at[i]!.wall || !at[j]!.wall) continue;
      for (let r = 0; r + 1 < R; r++) {
        const a = base + i * R + r,
          b = base + j * R + r;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  // All of them face up, whichever way the line runs.
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [
        indices[t]! * 3,
        indices[t + 1]! * 3,
        indices[t + 2]! * 3,
      ],
      up =
        (positions[b + 2]! - positions[a + 2]!) *
          (positions[c]! - positions[a]!) -
        (positions[b]! - positions[a]!) *
          (positions[c + 2]! - positions[a + 2]!);
    if (up > 0)
      [indices[t + 1], indices[t + 2]] = [indices[t + 2]!, indices[t + 1]!];
  }
  const count = positions.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    colors: Float32Array.from(colors),
    skin: Float32Array.from(skin),
    vein: new Float32Array(count * 4),
    lines: new Float32Array(count * 2),
    veinSkin: new Float32Array(count * 4),
    heat: new Float32Array(count),
    indices: Uint32Array.from(indices),
    asked: 0,
  };
}
/** The rock at the height of the cut, seen from above, as far as the walls below it reach: a flat sheet. */
function sheetOf(
  [x0, z0, x1, z1]: readonly [number, number, number, number],
  height: number,
  keep: Field,
  step = 1.6,
): Net {
  const nx = Math.ceil((x1 - x0) / step) + 1,
    nz = Math.ceil((z1 - z0) / step) + 1,
    positions = new Float32Array(3 * nx * nz),
    normals = new Float32Array(3 * nx * nz),
    indices: number[] = [];
  for (let k = 0; k < nz; k++)
    for (let i = 0; i < nx; i++) {
      const at = k * nx + i;
      positions.set([x0 + i * step, height, z0 + k * step], 3 * at);
      normals[3 * at + 1] = 1;
      if (i && k)
        indices.push(at, at - 1, at - nx - 1, at, at - nx - 1, at - nx);
    }
  return clip(
    { positions, normals, indices: Uint32Array.from(indices), asked: 0 },
    keep,
  );
}
