import type { AsteroidMineral } from "./rock-shape";
import {
  cells3,
  clamp,
  hash3,
  newCell,
  noise3,
  smooth,
  softMin,
} from "./rock-noise";
import { cellOnLine } from "./rock-pieces";

/**
 * A giant asteroid that ships fly into (wiki `Design/Features/Proposed/Giant Asteroids`): a handmade place
 * of 400 m and more that nobody can cut. Its outside, tunnels and hollows are a few circles. The walls that
 * stop a ship and the picture both come from `giantFields`, so what one sees is what one hits.
 *
 * World metres from its middle. The picture has x, height and z, which is -y of the world.
 */
export interface HollowSpot {
  x: number;
  y: number;
  /** Half of its width at the height of the ships. */
  r: number;
  /** Height of the ceiling and depth of the floor. */
  up: number;
  down: number;
}
/** What everybody can see from far away. */
export interface GiantShell {
  seed: number;
  stone: AsteroidMineral;
  /** Rounded lumps that make up the outside. */
  body: readonly { x: number; y: number; r: number; tall: number }[];
  /** Craters and dents of the outside. */
  dents: readonly { x: number; y: number; h: number; r: number }[];
  /** The way in, from outside to where the hidden part begins. */
  mouth: readonly HollowSpot[];
}
/** What is told only to those who are inside, or before the entrance. */
export interface GiantHeart {
  /** Strings of circles; the space between two of them is hollow as well. The first goes on from the mouth. */
  hollows: readonly (readonly HollowSpot[])[];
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
export interface GiantPlan extends Omit<GiantShell, "mouth"> {
  hollows: readonly { at: readonly HollowSpot[] }[];
  seams: GiantHeart["seams"];
  cut: number;
}
/** Without its heart it is a rock with a bay. */
export function giantPlan(
  { mouth, ...shell }: GiantShell,
  heart?: GiantHeart,
): GiantPlan {
  const [main = [], ...others] = heart?.hollows ?? [];
  return {
    ...shell,
    hollows: [{ at: [...mouth, ...main] }, ...others.map((at) => ({ at }))],
    seams: heart?.seams ?? [],
    cut: heart?.cut ?? 6,
  };
}
/** Metres in x, height and z; the answer is more than 0 in the rock, or in the open for a hollow. */
export type GiantField = (x: number, h: number, z: number) => number;
const softMax = (a: number, b: number, k: number) => -softMin(-a, -b, k);

/** Outside and hollow without their detail. */
function broadFields(plan: GiantPlan) {
  const { seed } = plan;
  /** The outside alone, more than 0 in the rock. */
  const outer: GiantField = (x, h, z) => {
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
  const hollow: GiantField = (x, h, z) => {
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

/** The same with layers, craters, ledges and rubble: what is drawn, and what is solid. */
export function giantFields(plan: GiantPlan) {
  const { seed } = plan,
    { outer, hollow } = broadFields(plan);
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
  const outside: GiantField = (x, h, z) => {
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
    walls: GiantField = (x, h, z) => {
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
    rock: GiantField = (x, h, z) => Math.min(outside(x, h, z), walls(x, h, z));
  return { outer, hollow, layer, outside, walls, rock };
}

/** Metres: the width of a cell of the walls, as in the rocks that lasers cut. */
const CELL_M = 2.5;
export interface GiantWalls {
  /** Half the width of the grid, in metres. */
  radius: number;
  n: number;
  /** 1 where there is rock at the height of the ships; rows go along +y of the world. */
  solid: Uint8Array;
}
export const giantRadius = ({ body }: Pick<GiantShell, "body">) =>
  Math.ceil(Math.max(...body.map(({ x, y, r }) => Math.hypot(x, y) + r)) + 12);
/** What stops ships, people and shots. It takes a moment, so the server keeps it. */
export function giantWalls(shell: GiantShell, heart?: GiantHeart): GiantWalls {
  const radius = giantRadius(shell),
    n = Math.ceil((2 * radius) / CELL_M),
    { rock } = giantFields(giantPlan(shell, heart)),
    solid = new Uint8Array(n * n),
    at = (i: number) => ((i + 0.5) * 2 * radius) / n - radius;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      if (Math.hypot(at(i), at(j)) < radius && rock(at(i), 0, -at(j)) > 0)
        solid[j * n + i] = 1;
  return { radius, n, solid };
}

type Spot = { x: number; y: number };
/** Is this place in the hidden part, behind the mouth? `more`: metres that the hollow is wider for this. */
export function inHeart(
  { mouth }: Pick<GiantShell, "mouth">,
  { hollows }: Pick<GiantHeart, "hollows">,
  at: Spot,
  more = 12,
) {
  const last = mouth.at(-1)!;
  let least = Infinity,
    deep = false;
  const look = (a: HollowSpot, b: HollowSpot, hidden: boolean) => {
    const dx = b.x - a.x,
      dy = b.y - a.y,
      t = clamp(
        ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1),
      ),
      out =
        Math.hypot(at.x - a.x - dx * t, at.y - a.y - dy * t) -
        (a.r + (b.r - a.r) * t);
    // At the end of the mouth both are as near: there one is not inside yet.
    if (out < least) [least, deep] = [out, hidden && (a !== last || t > 0)];
  };
  mouth.forEach((spot, i) => look(spot, mouth[i + 1] ?? spot, false));
  hollows.forEach((line, i) => {
    const all = i ? line : [last, ...line];
    all.forEach((spot, k) => {
      if (k + 1 < all.length || all.length === 1)
        look(spot, all[k + 1] ?? spot, true);
    });
  });
  return deep && least < more;
}
/** Metres that a place lies behind the end of the mouth, as the crow flies; less than 0 before it. */
export function behindMouth({ mouth }: Pick<GiantShell, "mouth">, at: Spot) {
  const last = mouth.at(-1)!,
    from = mouth.at(-2) ?? { x: 0, y: 0 },
    [dx, dy] = [last.x - from.x, last.y - from.y],
    [x, y] = [at.x - last.x, at.y - last.y],
    along = (x * dx + y * dy) / (Math.hypot(dx, dy) || 1);
  return along < 0 ? along : Math.hypot(x, y);
}
/** Can somebody who is not inside look into the hidden part from here? Only through the mouth, with no rock
 * in between. */
export function looksIn(
  { mouth }: Pick<GiantShell, "mouth">,
  { radius, n, solid }: GiantWalls,
  from: Spot,
  farM: number,
) {
  const { x, y } = mouth.at(-1)!,
    frame = (at: Spot) => ({ x: at.x / radius, y: at.y / radius });
  return (
    Math.hypot(from.x - x, from.y - y) <= farM &&
    cellOnLine(solid, n, frame(from), frame({ x, y })) < 0
  );
}
