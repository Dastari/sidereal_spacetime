/**
 * How a mining laser eats a rock and how the rock comes apart (#1180). Only cells and whole units of
 * ore, no place in space and no clock: the server decides with these rules, and the picture shows the
 * cracks where the rock will really break.
 *
 * A rock and all of its pieces share the grid of the rock that they came from. What is left of one is
 * one bit per cell.
 */
import { formSeed, rockForm } from "./rock-form";
import { beside, rockHash, rockNoise, type AsteroidShape } from "./rock-shape";

export const ROCK_RULES = {
  /** This part of the ore has been cut when a rock breaks. */
  breakAt: 0.4,
  /** The picture shows cracks from here on. */
  crackAt: 0.16,
  /** The laser eats this part of the cells together with all of the ore. */
  eaten: 0.55,
  /** A smaller rock, or one with less ore, is cut to the end and never breaks. So little ore still gives
   * every part some. */
  minRadiusM: 3.4,
  minUnits: 6,
  maxParts: 4,
  /** A part smaller than this share of the rock stays with its neighbour. */
  smallestShare: 0.12,
  /** About as large as the parts of a rock are. */
  partRadiusM: 2.9,
  /** With this many pieces about, no more rocks break in the field. */
  maxPiecesPerField: 48,
  /** A piece that nobody cuts is gone after this time. */
  untouchedMicros: 30n * 60n * 1_000_000n,
  /** And in any case after this one, long before the field grows a new rock for it. */
  longestMicros: 24n * 3600n * 1_000_000n,
} as const;

const SHAPES: readonly AsteroidShape[] = [
  "cratered",
  "boulder",
  "binary",
  "ridge",
  "boulder",
  "dumbbell",
  "cratered",
  "ridge",
];
/** Which of the few rocks a body with this seed is. */
export function rockKind(seed: number) {
  const kind = Math.imul(seed ^ (seed >>> 16), 0x9e3779b1) >>> 29;
  return { seed: kind, shape: SHAPES[kind]! };
}
/** Columns along one side of a rock that is near. From 30 m on it is carved, in cells of 2.5 m
 * (`rock-carving.ts`). */
export const rockResolution = (radiusM: number) =>
  radiusM < 8 ? 20 : radiusM < 30 ? 32 : 2 * Math.round(radiusM / 2.5);

export interface RockGrid {
  readonly n: number;
  /** 1 where the untouched rock has a column. */
  readonly solid: Uint8Array;
}
const grids = new Map<number, RockGrid>();
export const rockGrid = (seed: number, radiusM: number): RockGrid =>
  formGrid(formSeed(seed), rockResolution(radiusM));
/** The same by the number of its form (`rock-form.ts`). */
export function formGrid(form: number, n: number): RockGrid {
  const key = n * 1000 + form;
  let grid = grids.get(key);
  if (!grid) grids.set(key, (grid = { n, solid: rockForm(form, n) }));
  return grid;
}

/** What was carved out of a rock of an older form has no such mark. It does not fit the rock of today. */
const MARK = ".";
export const fitsForm = (packed: string) => packed.startsWith(MARK);
const DIGITS =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** The mark and six cells in a letter: 172 letters for a rock that breaks, 1068 for one of 100 m that is
 * carved. */
export function packCells(left: Uint8Array): string {
  let out = MARK;
  for (let k = 0; k < left.length; k += 6) {
    let six = 0;
    for (let i = 0; i < 6; i++) if (left[k + i]) six |= 1 << i;
    out += DIGITS[six];
  }
  return out;
}
/** The cells that are left. Nothing written down means that all of them are, and so does what was written
 * down for an older form: such a rock is whole again. */
export function unpackCells(packed: string, { n, solid }: RockGrid) {
  if (!fitsForm(packed) || packed.length !== 1 + Math.ceil((n * n) / 6))
    return solid.slice();
  const left = new Uint8Array(n * n);
  for (let k = 0; k < left.length; k++)
    left[k] =
      solid[k]! & (DIGITS.indexOf(packed[1 + Math.floor(k / 6)]!) >> (k % 6));
  return left;
}

/** Middle of a cell in the frame of the rock, whose radius is 1. */
export const cellAt = (k: number, n: number) => ({
  x: (((k % n) + 0.5) * 2) / n - 1,
  y: ((Math.floor(k / n) + 0.5) * 2) / n - 1,
});
export interface Spot {
  x: number;
  y: number;
}

/** The first cell on a straight line, which may go on by `past` behind its end. -1 for none. */
export function cellOnLine(
  left: Uint8Array,
  n: number,
  from: Spot,
  to: Spot,
  past = 0,
) {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    far = Math.hypot(dx, dy),
    // Only the part of the line that lies over the grid.
    middle = far && -(from.x * dx + from.y * dy) / far,
    begin = Math.max(0, middle - 1.5),
    end = Math.min(far + past, middle + 1.5),
    steps = Math.ceil(((end - begin) * n) / 2) * 4;
  for (let i = 0; far && i <= steps; i++) {
    const t = (begin + ((end - begin) * i) / (steps || 1)) / far,
      a = Math.floor(((from.x + dx * t + 1) * n) / 2),
      b = Math.floor(((from.y + dy * t + 1) * n) / 2);
    if (a >= 0 && a < n && b >= 0 && b < n && left[b * n + a]) return b * n + a;
  }
  return -1;
}
/** The first cell on the way from `from` to `to`, or the nearest one if the line meets none. */
export function firstCell(left: Uint8Array, n: number, from: Spot, to: Spot) {
  // On past the middle: a hollow rock may have its rest behind it.
  const hit = cellOnLine(left, n, from, to, 1);
  if (hit >= 0) return hit;
  let best = -1,
    least = Infinity;
  for (let k = 0; k < left.length; k++) {
    if (!left[k]) continue;
    const { x, y } = cellAt(k, n),
      apart = Math.hypot(x - from.x, y - from.y);
    if (apart < least) [best, least] = [k, apart];
  }
  return best;
}
/** Takes `count` cells away around the place that the laser is on. At least one is always left. */
export function bite(
  left: Uint8Array,
  n: number,
  from: Spot,
  to: Spot,
  count: number,
): void {
  const hit = firstCell(left, n, from, to);
  if (hit < 0) return;
  const at = cellAt(hit, n),
    near: { k: number; apart: number }[] = [];
  for (let k = 0; k < left.length; k++) {
    if (!left[k]) continue;
    const { x, y } = cellAt(k, n);
    near.push({
      k,
      apart: Math.hypot(x - at.x, y - at.y) + (0.8 / n) * rockHash(n, k % n, k),
    });
  }
  near.sort((a, b) => a.apart - b.apart);
  for (const { k } of near.slice(0, Math.min(count, near.length - 1)))
    left[k] = 0;
}
/** How many cells go with these units of ore. */
export function cellsFor(
  cellsLeft: number,
  { total, left }: { total: number; left: number },
  units: number,
) {
  const whole = cellsLeft / (1 - ROCK_RULES.eaten * (1 - left / total));
  return Math.max(1, Math.round((whole * ROCK_RULES.eaten * units) / total));
}

/** What still hangs together, the largest first. */
export function groups(
  left: Uint8Array,
  n: number,
  part?: Uint8Array,
): number[][] {
  const seen = new Uint8Array(left.length),
    out: number[][] = [];
  for (let k = 0; k < left.length; k++) {
    if (!left[k] || seen[k]) continue;
    const cells: number[] = [k];
    seen[k] = 1;
    for (let i = 0; i < cells.length; i++)
      for (const next of beside(cells[i]!, n))
        if (
          left[next] &&
          !seen[next] &&
          (!part || part[next] === part[cells[i]!])
        ) {
          seen[next] = 1;
          cells.push(next);
        }
    out.push(cells);
  }
  return out.sort((a, b) => b.length - a.length || a[0]! - b[0]!);
}

export interface BreakingRock {
  id: string;
  /** Middle and radius in the frame of the rock it came from, whose radius is 1. */
  middle: Spot;
  size: number;
  /** In metres. */
  radiusM: number;
}
/**
 * The parts that a rock comes apart into: 2 to 4, of unequal size, each in one piece. The lines
 * depend only on which rock it is, so the picture can show them before. Crumbs belong to no part.
 */
export function breakLines(
  left: Uint8Array,
  n: number,
  { id, middle, size, radiusM }: BreakingRock,
): number[][] {
  let salt = 7;
  for (const letter of id)
    salt = (Math.imul(salt, 31) + letter.charCodeAt(0)) >>> 0;
  const total = left.reduce((sum, cell) => sum + cell, 0),
    wanted = Math.max(
      2,
      Math.min(
        ROCK_RULES.maxParts,
        Math.round((0.75 * radiusM ** 2) / ROCK_RULES.partRadiusM ** 2),
      ),
    ),
    turn = rockHash(salt, 1, 1) * Math.PI * 2,
    hearts = Array.from({ length: wanted }, (_, i) => {
      const a =
          turn + ((i + 0.5 * rockHash(salt, i, 2)) * Math.PI * 2) / wanted,
        far = size * (0.38 + 0.3 * rockHash(salt, i, 3));
      return {
        x: middle.x + Math.cos(a) * far,
        y: middle.y + Math.sin(a) * far,
        pull: size * 0.34 * rockHash(salt, i, 4),
      };
    }),
    part = new Uint8Array(left.length);
  for (let k = 0; k < left.length; k++) {
    if (!left[k]) continue;
    const { x, y } = cellAt(k, n),
      rough = 6 / size;
    let least = Infinity;
    hearts.forEach((heart, i) => {
      const apart =
        Math.hypot(x - heart.x, y - heart.y) -
        heart.pull +
        size * 0.3 * rockNoise(salt + i, x * rough, y * rough);
      if (apart < least) [least, part[k]] = [apart, i];
    });
  }
  const parts = groups(left, n, part),
    of = new Int16Array(left.length).fill(-1);
  parts.forEach((cells, i) => cells.forEach((k) => (of[k] = i)));
  const whole = parts.map((cells, i) => ({ i, cells }));
  for (;;) {
    whole.sort((a, b) => b.cells.length - a.cells.length || a.i - b.i);
    const least = whole.at(-1);
    if (
      !least ||
      whole.length < 2 ||
      (whole.length <= ROCK_RULES.maxParts &&
        least.cells.length >= total * ROCK_RULES.smallestShare)
    )
      return whole.map(({ cells }) => cells);
    // To the neighbour with the longest border. What touches nothing is a crumb.
    const borders = new Map<number, number>();
    for (const k of least.cells)
      for (const next of beside(k, n))
        if (of[next]! >= 0 && of[next] !== least.i)
          borders.set(of[next]!, (borders.get(of[next]!) ?? 0) + 1);
    whole.pop();
    const [to] = [...borders].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const other = to && whole.find(({ i }) => i === to[0]);
    for (const k of least.cells) of[k] = other ? other.i : -1;
    if (other) other.cells = [...other.cells, ...least.cells];
  }
}

/**
 * Stone without ore, for guns: how much of it can still be chipped off, and how much that was at first.
 * It breaks by the same rules as ore does, and with nothing left the rest is dust.
 */
export function bareStone(
  left: Uint8Array,
  { n, solid }: RockGrid,
  radiusM: number,
  /** Of the rock that it came from. */
  rockM: number,
) {
  const count = (cells: Uint8Array) => cells.reduce((sum, one) => sum + one, 0),
    whole =
      radiusM < rockM
        ? Math.PI * ((radiusM * n) / (2 * CIRCLE * rockM)) ** 2
        : count(solid),
    total = whole * ROCK_RULES.eaten;
  return { left: Math.max(0, count(left) - whole + total), total };
}

/** Shares out whole units by weight. The shares always add up to exactly what there was. */
export function shareUnits(units: number, weights: readonly number[]) {
  const sum = weights.reduce((a, b) => a + b, 0),
    exact = weights.map((weight) => (units * weight) / sum),
    shares = exact.map(Math.floor);
  const order = exact
    .map((value, i) => ({ i, rest: value - shares[i]! }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i);
  let over = units - shares.reduce((a, b) => a + b, 0);
  for (const { i } of order) if (over-- > 0) shares[i]!++;
  return shares;
}

export interface PlacedPart {
  /** Middle and radius of the circle that stops ships and shots, in metres from the middle of the
   * grid. */
  x: number;
  y: number;
  radius: number;
  /** How far the part goes from where it broke off. */
  dx: number;
  dy: number;
}
/** Its cells are no circle, so the one around them is a little larger. */
const CIRCLE = 1.06;
/** A circle with the surface of the part around its middle. */
export function partCircle(cells: readonly number[], n: number, rockM: number) {
  let x = 0,
    y = 0;
  for (const k of cells) {
    const at = cellAt(k, n);
    x += at.x / cells.length;
    y += at.y / cells.length;
  }
  return {
    x: x * rockM,
    y: y * rockM,
    radius: CIRCLE * Math.sqrt(cells.length / Math.PI) * (2 / n) * rockM,
  };
}
/** Where the parts come to rest: apart from each other, so that a small ship gets a line on each. */
export function driftApart(
  parts: readonly (readonly number[])[],
  n: number,
  rockM: number,
): PlacedPart[] {
  const gap = 1.5,
    placed = parts.map((cells) => ({
      ...partCircle(cells, n, rockM),
      dx: 0,
      dy: 0,
    })),
    mass = placed.reduce((sum, p) => sum + p.radius ** 2, 0),
    mid = placed.reduce(
      (at, p) => ({
        x: at.x + (p.x * p.radius ** 2) / mass,
        y: at.y + (p.y * p.radius ** 2) / mass,
      }),
      { x: 0, y: 0 },
    );
  for (const p of placed) {
    // The small ones go farther.
    const away = Math.hypot(p.x - mid.x, p.y - mid.y) || 1,
      far = 1.2 + (0.35 * mass) / (p.radius * Math.sqrt(mass) + mass * 0.2);
    p.dx = ((p.x - mid.x) / away) * far;
    p.dy = ((p.y - mid.y) / away) * far;
  }
  for (let round = 0; round < 40; round++)
    for (const a of placed)
      for (const b of placed) {
        if (a === b) continue;
        const x = b.x + b.dx - a.x - a.dx,
          y = b.y + b.dy - a.y - a.dy,
          apart = Math.hypot(x, y) || 0.01,
          short = a.radius + b.radius + gap - apart;
        if (short <= 0) continue;
        a.dx -= ((x / apart) * short) / 2;
        a.dy -= ((y / apart) * short) / 2;
        b.dx += ((x / apart) * short) / 2;
        b.dy += ((y / apart) * short) / 2;
      }
  return placed;
}
