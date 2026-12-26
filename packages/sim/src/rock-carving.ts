/**
 * Massive asteroids are carved, not broken (#1180). Ships and shots move in one plane, so such a rock is
 * a grid of cells in plan view that a laser takes away one by one. What is left stops ships and shots:
 * a player cuts a notch, a tunnel or a hollow and flies into it.
 *
 * Nothing of this is stored but one bit per cell and what is left of each vein. How the ore lies in the
 * cells, how deep a cell is and how hard follow from the seed.
 */
import { rockGrid, rockKind, type RockGrid, type Spot } from "./rock-pieces";
import {
  ASTEROID_MINERALS,
  beside,
  drawFrom,
  noiseOf,
  orePattern,
  rockHash,
  type AsteroidMineral,
} from "./rock-shape";
import type { P2 } from "./eva";
import { MINING_DEFAULTS } from "@sidereal/content/asteroid-fields";
import { miningChunkDurationMicros } from "./mining";

export const CARVING = {
  /** From this radius on a rock is carved. */
  minRadiusM: 30,
  /** A rock is seen as soon as its middle is within 400 m, and it lies in one cell of space. */
  maxRadiusM: 150,
  /** Width of a cell. */
  cellM: 2.5,
  /** A piece that came loose and is no larger than this breaks like any other rock. */
  pieceRadiusM: 14,
  /** The laser clears a way this much wider than the ship on either side. */
  roomM: 2.5,
  /** Half of the widest way that a laser clears. */
  widestWayM: 20,
  /** Seconds for a cell of the crust with a laser of 0.4 kg a second. */
  crustSeconds: 1.1,
  /** How many times longer a cell in the very middle takes. */
  coreHardness: 3,
  minCellSeconds: 0.35,
  maxCellSeconds: 9,
  /** A loose part with fewer cells falls apart into floating ore. */
  crumbCells: 5,
  /** With fewer cells than this a rock may have become one that breaks. */
  smallCells: 140,
  /** Bare rock and the crystal of the core, of which there is little, have a pocket of other ore about every
   * this many cells either way, so that no way stays empty. */
  pocketCells: 6,
  /** Ore in a cell of a pocket, measured against one of a vein at the skin. */
  pocketWeight: 0.5,
  /** Ore of cells this near to each other floats in one lump, up to so many units. */
  gatherM: 7,
  gatherUnits: 40,
  /** Work is paid for in shares of this size. */
  payKg: 60,
} as const;

export const isMassive = (radiusM: number) => radiusM >= CARVING.minRadiusM;

export interface RockInside {
  readonly grid: RockGrid;
  /** Per cell, 0 at the skin to 1 in the middle. */
  readonly depth: Float32Array;
  /** Per cell, the number of its vein, or -1 for bare rock. */
  readonly vein: Int8Array;
  /** Per cell, its share of that vein. */
  readonly weight: Float32Array;
}
const insides = new Map<string, RockInside>();
const depths = new WeakMap<RockGrid, Float32Array>();
/** Steps to the nearest place without rock, from 0 to 1. */
function depthOf(grid: RockGrid) {
  let depth = depths.get(grid);
  if (depth) return depth;
  const { n, solid } = grid,
    steps = new Uint16Array(n * n),
    queue: number[] = [];
  for (let k = 0; k < solid.length; k++) {
    if (!solid[k]) continue;
    const around = beside(k, n);
    if (around.length < 4 || around.some((next) => !solid[next])) {
      steps[k] = 1;
      queue.push(k);
    }
  }
  for (let i = 0; i < queue.length; i++)
    for (const next of beside(queue[i]!, n))
      if (solid[next] && !steps[next]) {
        steps[next] = steps[queue[i]!]! + 1;
        queue.push(next);
      }
  const most = Math.max(1, ...queue.map((k) => steps[k]!)) - 1;
  depth = Float32Array.from(steps, (step) =>
    step ? (step - 1) / (most || 1) : 0,
  );
  depths.set(grid, depth);
  return depth;
}
/**
 * Where the ore lies. Each vein follows the pattern that its mineral shows on every rock, and more of it
 * lies deeper. The core is crystal if the rock has any, or else of the last vein: a reason to
 * carve all the way in. Pockets in the bare rock and in the core hold a little of the other ores: they show in a cut, not
 * on top.
 */
export function rockInside(
  seed: number,
  radiusM: number,
  /** What each vein looks like (`veinAppearanceForMaterial`), in their order. */
  minerals: readonly string[],
  /** What the places of the first ore, which comes up to the skin, and of all others follow from. The
   * server has secret ones, so that nobody can work out from the seed what lies in a rock. */
  keys?: { readonly skin: Uint32Array; readonly ore: Uint32Array },
): RockInside {
  const key = [
    seed,
    radiusM,
    ...minerals,
    ...(keys?.skin ?? []),
    ...(keys?.ore ?? []),
  ].join();
  let inside = insides.get(key);
  if (inside) return inside;
  const grid = rockGrid(seed, radiusM),
    { n, solid } = grid,
    depth = depthOf(grid),
    pattern = keys ?? { skin: rockKind(seed).seed, ore: rockKind(seed).seed },
    draw = drawFrom(pattern.ore),
    vein = new Int8Array(n * n).fill(-1),
    weight = new Float32Array(n * n),
    ores = minerals.map((mineral, i) => {
      const at = orePattern(
        i ? pattern.ore : pattern.skin,
        n,
        (ASTEROID_MINERALS as readonly string[]).includes(mineral)
          ? (mineral as AsteroidMineral)
          : (["silica", "copper", "iron"] as const)[i % 3]!,
      );
      return Uint8Array.from(solid, (_, k) => at(k % n, Math.floor(k / n)));
    }),
    crystal = minerals.indexOf("crystal"),
    core = crystal < 0 ? ores.length - 1 : crystal;
  for (let k = 0; k < solid.length; k++) {
    if (!solid[k]) continue;
    const x = (k % n) / n,
      y = Math.floor(k / n) / n;
    if (
      ores.length > 1 &&
      depth[k]! > 0.72 + 0.3 * noiseOf(draw, 77, x * 9, y * 9)
    )
      vein[k] = core;
    else
      for (let i = 0; i < ores.length; i++)
        // The patterns cross; here one, there another lies on top.
        if (ores[(i + Math.floor(4 * (x + y))) % ores.length]![k]) {
          vein[k] = (i + Math.floor(4 * (x + y))) % ores.length;
          break;
        }
  }
  const wide = CARVING.pocketCells,
    others = ores.length > 1 ? ores.length - (crystal < 0 ? 0 : 1) : 1,
    pocket = new Uint8Array(n * n);
  for (let gy = 0; gy * wide < n; gy++)
    for (let gx = 0; gx * wide < n; gx++) {
      const at = (i: number) => draw(31 + i, gx, gy),
        x = (gx + 0.2 + 0.6 * at(0)) * wide,
        y = (gy + 0.2 + 0.6 * at(1)) * wide,
        r = 0.9 + 0.7 * at(2),
        // Never crystal, which is only in the core and in its own vein.
        pick = Math.floor(at(3) * others),
        of = crystal >= 0 && pick >= crystal ? pick + 1 : pick;
      if (of >= ores.length) continue;
      for (let j = Math.floor(y - r); j <= y + r; j++)
        for (let i = Math.floor(x - r); i <= x + r; i++) {
          const k = j * n + i;
          if (i < 0 || j < 0 || i >= n || j >= n || !solid[k]) continue;
          if (vein[k]! >= 0 && vein[k] !== crystal) continue;
          if (Math.hypot(i + 0.5 - x, j + 0.5 - y) > r) continue;
          vein[k] = of;
          pocket[k] = 1;
        }
    }
  // No vein is without a place, or its ore could never be cut.
  for (let i = 0; i < ores.length; i++)
    if (!vein.includes(i))
      for (let k = 0; k < solid.length; k++)
        if (solid[k] && (k * 7 + i * 13) % 17 === 0) vein[k] = i;
  for (let k = 0; k < solid.length; k++)
    if (vein[k]! >= 0)
      weight[k] = pocket[k]
        ? CARVING.pocketWeight * (1 + 2.5 * depth[k]!)
        : 1 + 2.5 * depth[k]! ** 2;
  if (insides.size >= 64) insides.clear();
  insides.set(key, (inside = { grid, depth, vein, weight }));
  return inside;
}

/**
 * Whole units of ore in a cell that is about to go. The last cell of a vein always holds the rest. Of
 * something rare, here and there a cell holds one, not only the last ones.
 */
export function oreInCell(
  { vein, weight }: RockInside,
  left: Uint8Array,
  k: number,
  remaining: number,
) {
  let sum = 0;
  for (let j = 0; j < left.length; j++)
    if (left[j] && vein[j] === vein[k]) sum += weight[j]!;
  return sum > 0
    ? Math.min(
        remaining,
        Math.floor((remaining * weight[k]!) / sum + rockHash(vein[k]!, k, 0)),
      )
    : 0;
}
/** What part of a vein lies in these cells. */
export const veinWeight = (
  { vein, weight }: RockInside,
  cells: readonly number[],
  of: number,
) => cells.reduce((sum, k) => sum + (vein[k] === of ? weight[k]! : 0), 0);

/**
 * Seconds that a laser needs for a cell. A stronger one is quicker, above all in the hard core. Ore never
 * comes quicker than out of a rock that breaks (`miningChunkDurationMicros`), however rich the rock is.
 */
export function cellSeconds(
  rateKgPerS: number,
  depth: number,
  kg: number,
  rules = MINING_DEFAULTS,
) {
  const rate = Math.max(0.1, rateKgPerS),
    rock =
      (CARVING.crustSeconds * (1 + (CARVING.coreHardness - 1) * depth ** 1.5)) /
      Math.sqrt(rate / 0.4),
    { chunkUnits } = rules,
    kgPerS =
      (1e6 * chunkUnits) /
      Number(miningChunkDurationMicros(rate, 1, chunkUnits, rules));
  return Math.max(
    CARVING.minCellSeconds,
    Math.min(CARVING.maxCellSeconds, rock),
    kg / kgPerS,
  );
}

/**
 * The next cell that a laser takes on its way from `from` through `aim` (frame of the rock, whose radius
 * is 1): the nearest one along the line within half a way's width, and here and there one more beside it,
 * so that no wall is as straight as a ruler. A laser that is held on one point drives a tunnel that the
 * ship fits through. -1 when nothing is left within `reach`.
 */
export function nextCell(
  left: Uint8Array,
  n: number,
  from: Spot,
  aim: Spot,
  halfWay: number,
  reach: number,
  /** Cells that other lasers are on. */
  taken?: ReadonlySet<number>,
) {
  const dx = aim.x - from.x,
    dy = aim.y - from.y,
    far = Math.hypot(dx, dy) || 1;
  let best = -1,
    least = Infinity;
  for (let k = 0; k < left.length; k++) {
    if (!left[k] || taken?.has(k)) continue;
    const x = (((k % n) + 0.5) * 2) / n - 1 - from.x,
      y = ((Math.floor(k / n) + 0.5) * 2) / n - 1 - from.y,
      along = (x * dx + y * dy) / far,
      across = Math.abs(y * dx - x * dy) / far;
    if (
      along < 0 ||
      along > reach ||
      across > halfWay + (3.2 / n) * rockHash(17, k, n)
    )
      continue;
    // The middle goes first, so that the head of the tunnel is round.
    const cost = along + 0.4 * across;
    if (cost < least) [best, least] = [k, cost];
  }
  return best;
}

/** Can taking this cell away have parted the rock? Asked before the long search for loose parts. */
export function mayPart(left: Uint8Array, n: number, k: number) {
  const x = k % n,
    y = Math.floor(k / n),
    ring = [
      [0, -1],
      [1, -1],
      [1, 0],
      [1, 1],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [-1, -1],
    ].map(([i, j]) => {
      const a = x + i!,
        b = y + j!;
      return a >= 0 && a < n && b >= 0 && b < n && !!left[b * n + a];
    });
  // Runs of neighbours that hang together; one that touches only by its corner does not count.
  let runs = 0;
  for (let i = 0; i < 8; i += 2)
    if (ring[i] && !(ring[(i + 7) % 8] && ring[(i + 6) % 8])) runs++;
  return runs > 1;
}

/** The cells in a window as few rectangles, in metres from the middle of the grid. */
export function solidParts(
  left: Uint8Array,
  n: number,
  radiusM: number,
  window: { minX: number; maxX: number; minY: number; maxY: number },
): P2[][] {
  const cell = (2 * radiusM) / n,
    clamp = (at: number) =>
      Math.max(0, Math.min(n - 1, Math.floor((at + radiusM) / cell))),
    [x0, x1, y0, y1] = [window.minX, window.maxX, window.minY, window.maxY].map(
      clamp,
    ) as [number, number, number, number];
  if (
    window.maxX < -radiusM ||
    window.minX > radiusM ||
    window.maxY < -radiusM ||
    window.minY > radiusM
  )
    return [];
  const done = new Set<number>(),
    out: P2[][] = [];
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const k = y * n + x;
      if (!left[k] || done.has(k)) continue;
      let wide = 1,
        high = 1;
      while (x + wide <= x1 && left[k + wide] && !done.has(k + wide)) wide++;
      const row = (j: number) => {
        for (let i = 0; i < wide; i++)
          if (!left[k + j * n + i] || done.has(k + j * n + i)) return false;
        return true;
      };
      while (y + high <= y1 && row(high)) high++;
      for (let j = 0; j < high; j++)
        for (let i = 0; i < wide; i++) done.add(k + j * n + i);
      const [ax, ay] = [x * cell - radiusM, y * cell - radiusM],
        [bx, by] = [ax + wide * cell, ay + high * cell];
      out.push([
        [ax, ay],
        [bx, ay],
        [bx, by],
        [ax, by],
      ]);
    }
  return out;
}

/**
 * Where a small circle that touches or lies in a carved rock is pushed to: along the walls of a cut, or
 * out of the stone to the nearest open place. `at` is in metres from the middle of the grid. Undefined
 * when it touches nothing.
 */
export function pushOutOfCells(
  left: Uint8Array,
  n: number,
  radiusM: number,
  at: { x: number; y: number },
  body: number,
): { x: number; y: number } | undefined {
  const cell = (2 * radiusM) / n,
    inside = Math.min(body, cell / 2),
    column = (v: number) => Math.floor((v + radiusM) / cell),
    solid = (cx: number, cy: number) =>
      cx >= 0 && cy >= 0 && cx < n && cy < n && !!left[cy * n + cx],
    /** Nearest place to `v` in this row or column of cells, `room` away from its borders. */
    within = (v: number, c: number, room: number) => {
      const from = c * cell - radiusM;
      return Math.max(from + room, Math.min(from + cell - room, v));
    };
  let { x, y } = at;
  if (solid(column(x), column(y))) {
    // The middle lies in stone: to the nearest open cell, ring by ring.
    const cx = column(x),
      cy = column(y);
    let best: { x: number; y: number; apart: number } | undefined;
    for (let ring = 1; ring <= n; ring++) {
      if (best && (ring - 1) * cell > best.apart) break;
      for (let j = -ring; j <= ring; j++)
        for (
          let i = -ring;
          i <= ring;
          i += Math.abs(j) === ring ? 1 : 2 * ring
        ) {
          if (solid(cx + i, cy + j)) continue;
          const px = within(x, cx + i, i ? inside : 0),
            py = within(y, cy + j, j ? inside : 0),
            apart = Math.hypot(px - x, py - y);
          if (!best || apart < best.apart) best = { x: px, y: py, apart };
        }
    }
    if (best) ({ x, y } = best);
  }
  // Away from every cell that it still touches. A corner takes more than one round, and so do cells that
  // are smaller than the circle.
  for (let round = 0; round < 24; round++) {
    let deepest = 1e-6,
      to: { x: number; y: number } | undefined;
    for (let cy = column(y - body); cy <= column(y + body); cy++)
      for (let cx = column(x - body); cx <= column(x + body); cx++) {
        if (!solid(cx, cy)) continue;
        const dx = x - within(x, cx, 0),
          dy = y - within(y, cy, 0),
          far = Math.hypot(dx, dy),
          deep = body - far;
        if (far && deep > deepest) {
          deepest = deep;
          to = { x: x + (dx / far) * deep, y: y + (dy / far) * deep };
        }
      }
    if (!to) break;
    ({ x, y } = to);
  }
  return x === at.x && y === at.y ? undefined : { x, y };
}
