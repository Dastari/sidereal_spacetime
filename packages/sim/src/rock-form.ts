import { rockHash, rockNoise } from "./rock-shape";

/** How much of its circle a rock fills, and how thin it may be at its thinnest, as a share of its width. */
export const ROCK_FORM = { least: 0.6, most: 0.8, thin: 0.25 } as const;
/** The forms that rocks have, so that a field of hundreds shares a few pictures: those of the first 160
 * that differ most from each other, however they are turned. */
const FORMS = [
  0, 87, 63, 20, 102, 75, 155, 1, 35, 85, 148, 17, 50, 61, 23, 22, 6, 74, 138,
  142, 119, 70, 24, 65,
] as const;
export const ROCK_FORMS: readonly number[] = FORMS;
/** Which of them a rock with this seed has. */
export const formSeed = (seed: number) =>
  FORMS[
    ((Math.imul(seed ^ (seed >>> 16), 0x9e3779b1) >>> 8) * FORMS.length) >>> 24
  ]!;
/**
 * The form of a rock in the plane of the ships: a bulky mass with an edge of a few large planes, broken by
 * a notch or two, a piece that is missing, or a waist. Each seed is a rock of its own. Picture, ships, shots
 * and lasers all use these cells.
 */
export function rockForm(seed: number, n: number): Uint8Array {
  let form = new Uint8Array(n * n);
  // What would leave too little of the rock is cut less deep, down to a plain lump.
  for (const deep of [1, 0.75, 0.5, 0.25, 0]) {
    form = cut(seed, n, deep);
    let filled = 0;
    for (const there of form) filled += there;
    if (filled >= ROCK_FORM.least * (Math.PI / 4) * n * n) break;
  }
  return form;
}
function cut(seed: number, n: number, depth: number) {
  const of = (i: number) => rockHash(seed, i, 71),
    turn = of(0) * 2 * Math.PI,
    cos = Math.cos(turn),
    sin = Math.sin(turn),
    narrow = 1 - depth * (0.02 + 0.22 * of(1)),
    corners = 6 + Math.floor(of(2) * 4),
    shape = Array.from({ length: corners }, (_, i) => {
      const angle = ((i + 0.6 * (of(10 + i) - 0.5)) / corners) * 2 * Math.PI,
        far = 1 - depth * 0.17 * of(30 + i);
      return [Math.cos(angle) * far, Math.sin(angle) * far * narrow] as const;
    }),
    waist = of(3) > 0.78,
    across = 1.57 + 0.5 * (of(7) - 0.5),
    /** Straight cuts to a point inside: where it opens, where it ends, half its width at the opening. */
    notches = Array.from(
      { length: waist ? 2 : of(8) < 0.55 ? 1 : 2 },
      (_, i) => {
        const angle = waist ? across + i * Math.PI : of(50 + i) * 2 * Math.PI,
          lean = angle + (of(60 + i) - 0.5) * 0.7,
          end = 0.95 - depth * (0.28 + 0.24 * of(70 + i));
        return {
          out: [1.1 * Math.cos(angle), 1.1 * narrow * Math.sin(angle)],
          end: [end * Math.cos(lean), end * narrow * Math.sin(lean)],
          half: 0.2 + 0.22 * of(80 + i),
        };
      },
    ),
    biteAt = of(4) * 2 * Math.PI,
    bite = !waist &&
      of(5) < 0.5 && {
        x: Math.cos(biteAt),
        y: narrow * Math.sin(biteAt),
        r: depth * (0.3 + 0.2 * of(6)),
      };
  const solid = (x: number, y: number) => {
    const u = x * cos - y * sin + 0.035 * rockNoise(seed + 5, 6 * x, 6 * y),
      v = x * sin + y * cos + 0.035 * rockNoise(seed + 6, 6 * x, 6 * y);
    for (let i = 0; i < corners; i++) {
      const [ax, ay] = shape[i]!,
        [bx, by] = shape[(i + 1) % corners]!;
      if ((bx - ax) * (v - ay) - (by - ay) * (u - ax) < 0) return false;
    }
    for (const { out, end, half } of notches) {
      const dx = out[0]! - end[0]!,
        dy = out[1]! - end[1]!,
        long = Math.hypot(dx, dy),
        t = ((u - end[0]!) * dx + (v - end[1]!) * dy) / long / long,
        aside = Math.abs((u - end[0]!) * dy - (v - end[1]!) * dx) / long;
      if (t > 0 && aside < half * t) return false;
    }
    // A piece that broke out leaves straight edges, not a circle.
    if (bite) {
      const p = u - bite.x,
        q = v - bite.y,
        w = biteAt * 3;
      if (
        Math.max(
          Math.abs(p * Math.cos(w) + q * Math.sin(w)),
          Math.abs(p * Math.cos(w + 1.05) + q * Math.sin(w + 1.05)),
          Math.abs(p * Math.cos(w + 2.1) + q * Math.sin(w + 2.1)),
        ) < bite.r
      )
        return false;
    }
    return true;
  };
  // As large as its circle allows, whatever was cut away.
  let far = 0,
    mx = 0,
    my = 0,
    count = 0;
  const fine = 48,
    at = (i: number) => ((i + 0.5) / fine) * 2.4 - 1.2;
  for (const middle of [true, false])
    for (let j = 0; j < fine; j++)
      for (let i = 0; i < fine; i++) {
        if (!solid(at(i), at(j))) continue;
        if (middle) ((mx += at(i)), (my += at(j)), count++);
        else
          far = Math.max(
            far,
            Math.hypot(at(i) - mx / count, at(j) - my / count),
          );
      }
  ((mx /= count), (my /= count));
  const cells = new Uint8Array(n * n);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) * 2) / n - 1,
        y = ((j + 0.5) * 2) / n - 1;
      if (
        Math.hypot(Math.abs(x) + 1 / n, Math.abs(y) + 1 / n) <= 1 &&
        solid(mx + x * far, my + y * far)
      )
        cells[j * n + i] = 1;
    }
  return largest(thick(cells, n), n);
}
/** Without everything that is thinner than allowed: what a disc of that width cannot get into goes away. */
function thick(cells: Uint8Array, n: number) {
  const r = (ROCK_FORM.thin * n) / 2,
    disc: [number, number][] = [];
  for (let j = -Math.ceil(r); j <= r; j++)
    for (let i = -Math.ceil(r); i <= r; i++)
      if (Math.hypot(i, j) <= r) disc.push([i, j]);
  const out = new Uint8Array(n * n),
    at = (i: number, j: number) =>
      i >= 0 && j >= 0 && i < n && j < n && cells[j * n + i];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++)
      if (disc.every(([a, b]) => at(i + a, j + b)))
        for (const [a, b] of disc) out[(j + b) * n + i + a] = 1;
  return out;
}
/** Only the largest part that hangs together. */
function largest(cells: Uint8Array, n: number) {
  const part = new Int32Array(n * n);
  let best = 0,
    most = 0,
    parts = 0;
  for (let start = 0; start < n * n; start++) {
    if (!cells[start] || part[start]) continue;
    const open = [start];
    part[start] = ++parts;
    for (const k of open)
      for (const [to, there] of [
        [k - 1, k % n > 0],
        [k + 1, k % n < n - 1],
        [k - n, k >= n],
        [k + n, k < n * n - n],
      ] as const)
        if (there && cells[to] && !part[to]) {
          part[to] = parts;
          open.push(to);
        }
    if (open.length > most) ((most = open.length), (best = parts));
  }
  return cells.map((_, k) => (best && part[k] === best ? 1 : 0));
}
