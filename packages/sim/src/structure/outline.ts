/** Geometry of the outline of a hull: corners, curves, and plates that fit in it. */
import { hash01 } from "@sidereal/content/construction-grammar";
import { TEXELS, toPlan, type Pt2 } from "./layers";
import { type Range } from "./input";
import { frameOf, turnOf, lengthOf } from "./pen";

/** How an outline turns at the start of side `i`; positive at an outer corner. */
export function bendAt(outline: readonly Pt2[], i: number) {
  const n = outline.length,
    at = (k: number) => outline[(((i + k) % n) + n) % n]!,
    by = turnOf(at(0), at(1)) - turnOf(at(-1), at(0));
  return Math.atan2(Math.sin(by), Math.cos(by));
}
/** Ends of a strip that runs along side `i` and meets the next ones. */
export const mitreOf = (outline: readonly Pt2[], i: number): Range => [
  Math.tan(bendAt(outline, i) / 2),
  -Math.tan(bendAt(outline, i + 1) / 2),
];
/** Below this a corner belongs to a curve, radians. */
export const SMOOTH = 0.3;
/** Is corner `i` a place where a curve runs on? */
export const smoothAt = (outline: readonly Pt2[], i: number) =>
  Math.abs(bendAt(outline, i)) < SMOOTH;
/** Side `i` as part of a curve: many short sides that turn a little each. They
 * share plates of about a metre and a half. */
export function curveAt(outline: readonly Pt2[], i: number) {
  const n = outline.length,
    index = (k: number) => ((k % n) + n) % n,
    smooth = (k: number) => {
      const by = Math.abs(bendAt(outline, index(k)));
      return by > 1e-6 && by < SMOOTH;
    },
    length = (k: number) =>
      lengthOf(outline[index(k)]!, outline[index(k + 1)]!) * TEXELS,
    short = (k: number) => length(k) < 16 && (smooth(k) || smooth(k + 1));
  if (!short(i)) return;
  let from = i,
    to = i;
  while (to - from < n - 1 && smooth(from) && short(from - 1)) from--;
  while (to - from < n - 1 && smooth(to + 1) && short(to + 1)) to++;
  const count = to - from + 1,
    plates = Math.max(1, Math.round((count * length(i)) / 26)),
    plate = (k: number) => Math.floor(((k - from) * plates) / count);
  let nth = 0;
  while (i - nth > from && plate(i - nth - 1) === plate(i)) nth++;
  return {
    plate: plate(i),
    /** How many plates the whole curve has. */
    plates,
    /** Which short side of its plate it is. */
    nth,
    first: i === from || plate(i - 1) !== plate(i),
    last: i === to || plate(i + 1) !== plate(i),
  };
}
/** Does the wall run on over corner `i`? On a curve and in a straight line it does. A bend
 * between two flat sides is a corner like any other, however slight. */
export const runsOn = (outline: readonly Pt2[], i: number) =>
  smoothAt(outline, i) &&
  (Math.abs(bendAt(outline, i)) < 1e-6 ||
    !!curveAt(outline, i) ||
    !!curveAt(outline, i - 1));
/** The number of every side, for all that is chosen by it. The sides that a changed hull
 * has kept from its plan (`base`) keep the plan's numbers too, so that nothing on them
 * changes when a room is added elsewhere. A new side gets one of its own; its seed is its
 * place. */
export function sideNumbers(
  outline: readonly Pt2[],
  base?: readonly Pt2[],
): { nr: number; seed: string }[] {
  const n = outline.length;
  if (!base) return outline.map((_, i) => ({ nr: i, seed: String(i) }));
  const near = (p: Pt2, q: Pt2) =>
      Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[1] - q[1]) < 1e-6,
    out = outline.map((a, i) =>
      base.findIndex(
        (p, k) =>
          near(p, a) &&
          near(base[(k + 1) % base.length]!, outline[(i + 1) % n]!),
      ),
    );
  let next = base.length;
  return out.map((nr, i) => {
    if (nr >= 0) return { nr, seed: String(nr) };
    const beside = [out[(i + n - 1) % n]!, out[(i + 1) % n]!];
    // Every eighteenth side has the same step (`own` in hull.ts). Round a notch sides
    // meet that are no neighbours: equal ones stay as far from each other as they can.
    const free = base.length < 12,
      taken = (k: number) =>
        beside.some((o) => o >= 0 && o % 3 === k % 3) ||
        (free && k % 18 < base.length);
    while (taken(next)) next++;
    const own = next++;
    out[i] = own;
    const [a, b] = [outline[i]!, outline[(i + 1) % n]!];
    return { nr: own, seed: `${a[0]},${a[1]}-${b[0]},${b[1]}` };
  });
}
export const holds = (outline: readonly Pt2[], x: number, y: number) => {
  let odd = false;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + outline.length - 1) % outline.length]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      odd = !odd;
  });
  return odd;
};
/** How far a strip behind side `i` can reach into the ship and stay inside of it, at
 * most `most` texels. In the thin tip beside a hollow curve that is very little. */
export function roomBehind(
  outlines: readonly (readonly Pt2[])[],
  outline: readonly Pt2[],
  i: number,
  ends: Range,
  most: number,
) {
  const a = outline[i]!,
    b = outline[(i + 1) % outline.length]!,
    length = lengthOf(a, b) * TEXELS,
    frame = frameOf(a, b);
  for (let by = 2; by <= most; by += 2)
    for (const along of [ends[0] * by, length / 2, length + ends[1] * by])
      if (
        !outlines.some((o) => holds(o, ...toPlan(frame, along, by))) &&
        // A mitred end lies right on the line between two sides.
        !outlines.some((o) =>
          holds(
            o,
            ...toPlan(frame, along + Math.sign(length / 2 - along) * 0.5, by),
          ),
        )
      )
        return by - 2;
  return most;
}
/** Rectangles that fill a set of tiles; `sizes` in order of preference. */
export function fillTiles(
  tiles: Iterable<string>,
  sizes: readonly (readonly [number, number])[],
  seed: string,
) {
  const free = new Set(tiles),
    out: { x: number; y: number; w: number; d: number }[] = [],
    order = [...free]
      .map((k) => k.split(",").map(Number) as [number, number])
      .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (const [x, y] of order) {
    if (!free.has(`${x},${y}`)) continue;
    const start = Math.floor(hash01(seed, x, y) * 2),
      pick =
        [...sizes.slice(start), ...sizes.slice(0, start), [1, 1] as const].find(
          ([w, d]) => {
            for (let i = 0; i < w; i++)
              for (let j = 0; j < d; j++)
                if (!free.has(`${x + i},${y + j}`)) return false;
            return true;
          },
        ) ?? ([1, 1] as const);
    for (let i = 0; i < pick[0]; i++)
      for (let j = 0; j < pick[1]; j++) free.delete(`${x + i},${y + j}`);
    out.push({ x, y, w: pick[0], d: pick[1] });
  }
  return out;
}
/** A tip as sharp as a needle ends where it is `width` metres wide: strips
 * along its two sides have no corner in which they could meet. */
export function blunt(outline: readonly Pt2[], width = 0.125): Pt2[] {
  const n = outline.length;
  return outline.flatMap((p, i): Pt2[] => {
    if (bendAt(outline, i) < 2.4) return [p];
    const ends = [outline[(i + n - 1) % n]!, outline[(i + 1) % n]!],
      [a, b] = ends.map((q): Pt2 => {
        const l = lengthOf(p, q);
        return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
      }) as [Pt2, Pt2],
      far = Math.min(
        width / Math.hypot(a[0] - b[0], a[1] - b[1]),
        ...ends.map((q) => lengthOf(p, q) * 0.9),
      );
    return [a, b].map((v) => [p[0] + v[0] * far, p[1] + v[1] * far]);
  });
}
/** Where two sides of a loop cross, the part between them is inside out. */
function untangle(loop: Pt2[]): Pt2[][] {
  const n = loop.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if ((j + 1) % n === i) continue;
      const [a, b, c, d] = [
          loop[i]!,
          loop[i + 1]!,
          loop[j]!,
          loop[(j + 1) % n]!,
        ],
        [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]],
        across = ux * vy - uy * vx;
      if (Math.abs(across) < 1e-9) continue;
      const t = ((c[0] - a[0]) * vy - (c[1] - a[1]) * vx) / across,
        s = ((c[0] - a[0]) * uy - (c[1] - a[1]) * ux) / across;
      if (t <= 1e-6 || t >= 1 - 1e-6 || s <= 1e-6 || s >= 1 - 1e-6) continue;
      const x: Pt2 = [a[0] + ux * t, a[1] + uy * t];
      return [
        ...untangle([...loop.slice(0, i + 1), x, ...loop.slice(j + 1)]),
        ...untangle([x, ...loop.slice(i + 1, j + 1)]),
      ];
    }
  return areaOf(loop) > 1 ? [loop] : [];
}
/** The outline in texels, every side moved into the ship by `by`. A sharp inner
 * corner keeps its place: behind it the ship goes on, and nothing is cut. */
export function insetOutline(outline: readonly Pt2[], by: number): Pt2[][] {
  const n = outline.length,
    out: Pt2[] = [];
  outline.forEach(([x, y], i) => {
    const bend = bendAt(outline, i),
      p: Pt2 = [x * TEXELS, y * TEXELS],
      [a, b] = [
        turnOf(outline[(i + n - 1) % n]!, outline[i]!),
        turnOf(outline[i]!, outline[(i + 1) % n]!),
      ].map((turn): Pt2 => [-Math.sin(turn) * by, Math.cos(turn) * by]) as [
        Pt2,
        Pt2,
      ];
    if (by && bend <= -SMOOTH)
      out.push([p[0] + a[0], p[1] + a[1]], p, [p[0] + b[0], p[1] + b[1]]);
    else {
      const d = 1 + Math.cos(bend);
      out.push([p[0] + (a[0] + b[0]) / d, p[1] + (a[1] + b[1]) / d]);
    }
  });
  return by ? untangle(out) : [out];
}
export const areaOf = (points: readonly Pt2[]) =>
  points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length]!;
    return sum + (x * v - u * y) / 2;
  }, 0);
/** What lies left of the line from a to b. A hollow shape can fall apart. */
function leftOf(shape: readonly Pt2[], a: Pt2, b: Pt2): Pt2[][] {
  const l = lengthOf(a, b),
    [dx, dy] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l],
    side = shape.map(([x, y]) => {
      const s = dx * (y - a[1]) - dy * (x - a[0]);
      return Math.abs(s) < 1e-6 ? 0 : s;
    });
  if (side.every((s) => s >= 0)) return [[...shape]];
  if (side.every((s) => s <= 0)) return [];
  // Chains of corners on the left, each between the two places where the shape
  // crosses the line.
  const n = shape.length,
    along = ([x, y]: Pt2) => dx * (x - a[0]) + dy * (y - a[1]),
    chains: Pt2[][] = [],
    first = side.findIndex((s, i) => s <= 0 && side[(i + 1) % n]! > 0);
  let chain: Pt2[] | undefined;
  for (let k = 0; k < n; k++) {
    const i = (first + k) % n,
      j = (i + 1) % n,
      [u, v] = [side[i]!, side[j]!],
      t = u / (u - v),
      m = (): Pt2 => [
        shape[i]![0] + (shape[j]![0] - shape[i]![0]) * t,
        shape[i]![1] + (shape[j]![1] - shape[i]![1]) * t,
      ];
    if (u <= 0 && v > 0) chain = [u ? m() : shape[i]!];
    if (!chain) continue;
    if (v > 0) chain.push(shape[j]!);
    else {
      chain.push(v ? m() : shape[j]!);
      chains.push(chain);
      chain = undefined;
    }
  }
  // The places in order along the line: the shape lies between the first and the
  // second, the third and the fourth, and so on.
  const places = chains
      .flatMap((c, i) => [
        { i, end: 0, at: along(c[0]!) },
        { i, end: 1, at: along(c.at(-1)!) },
      ])
      .sort((p, q) => p.at - q.at || q.end - p.end),
    next = new Map<number, number>();
  for (let k = 0; k + 1 < places.length; k += 2) {
    const [p, q] = [places[k]!, places[k + 1]!];
    if (p.end) next.set(p.i, q.i);
    else next.set(q.i, p.i);
  }
  const out: Pt2[][] = [],
    left = new Set(chains.keys());
  for (const start of chains.keys()) {
    if (!left.has(start)) continue;
    const loop: Pt2[] = [];
    for (let i: number | undefined = start; i !== undefined && left.has(i);) {
      left.delete(i);
      loop.push(...chains[i]!);
      i = next.get(i);
    }
    out.push(loop);
  }
  return out;
}
/** Corners that do nothing go: double ones, and those on a straight line. */
function tidy(shape: readonly Pt2[]): Pt2[] {
  const near = shape.filter(
    (p, i) => lengthOf(p, shape[(i + 1) % shape.length]!) > 0.2,
  );
  return near.filter((p, i) => {
    const a = near[(i + near.length - 1) % near.length]!,
      b = near[(i + 1) % near.length]!;
    return (
      Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) >
      1e-3 * lengthOf(a, b)
    );
  });
}
/** The parts of a convex shape that lie inside the loops, see `insetOutline`. They
 * follow a hollow curve of it, so they need not be convex. */
export function partsIn(points: readonly Pt2[], loops: readonly Pt2[][]) {
  let parts = [...loops];
  points.forEach((a, i) => {
    const b = points[(i + 1) % points.length]!;
    parts = parts.flatMap((part) => leftOf(part, a, b));
  });
  // A splinter of a few texels is nothing one can see.
  return parts.map(tidy).filter((p) => p.length > 2 && areaOf(p) > 2);
}
/** Tiles that run past a sharp inner corner are divided there, so that every
 * plate beside it is a whole rectangle. */
export function divideAt(
  outline: readonly Pt2[],
  [x, y, w, d]: readonly [number, number, number, number],
): [number, number, number, number][] {
  for (const [i, [a, b]] of outline.entries()) {
    if (bendAt(outline, i) > -SMOOTH || a % 1 || b % 1) continue;
    if (a > x && a < x + w && (b === y || b === y + d))
      return [
        [x, y, a - x, d],
        [a, y, x + w - a, d],
      ];
    if (b > y && b < y + d && (a === x || a === x + w))
      return [
        [x, y, w, b - y],
        [x, b, w, y + d - b],
      ];
  }
  return [[x, y, w, d]];
}
