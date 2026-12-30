/** Where a load is on its way into the hold: the points that the server sent once, read at any moment.
 * No state and nothing drawn here, so everybody sees the same place without a write per step. */
export interface WayPoint {
  /** Ship-local metres, height above the deck, seconds from the start. */
  readonly x: number;
  readonly y: number;
  readonly h: number;
  readonly s: number;
}
/** A load that the server has set down on the deck of a ship is a new row with this before its old ID. It
 * is still the same thing: it keeps its shape, and nothing fades out and in again. */
const SET_DOWN = "floor:";
export const wasSetDown = (id: string) => id.startsWith(SET_DOWN);
export const sameLoad = (id: string) =>
  wasSetDown(id) ? id.slice(SET_DOWN.length) : id;
export interface WayPlace {
  x: number;
  y: number;
  h: number;
}
/** The corners of the way are cut within this much time, and never by more than this many metres. */
const ROUND_S = 0.6,
  ROUND_M = 0.5;

function straight(points: readonly WayPoint[], s: number, out: WayPlace) {
  let i = 1;
  while (i < points.length - 1 && points[i]!.s <= s) i++;
  const b = points[Math.min(i, points.length - 1)]!,
    a = points[Math.max(0, i - 1)]!,
    t = b.s > a.s ? Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s))) : 1;
  out.x = a.x + (b.x - a.x) * t;
  out.y = a.y + (b.y - a.y) * t;
  out.h = a.h + (b.h - a.h) * t;
  return out;
}
const before = { x: 0, y: 0, h: 0 },
  after = { x: 0, y: 0, h: 0 },
  exact = { x: 0, y: 0, h: 0 };
/** The place at `s` seconds, with its corners rounded. It starts and ends exactly on the way. */
export function placeOnWay(
  points: readonly WayPoint[],
  s: number,
  out: WayPlace,
  most = ROUND_M,
): WayPlace {
  const end = points[points.length - 1]!.s,
    at = Math.max(points[0]!.s, Math.min(end, s)),
    wide = Math.min(ROUND_S, at - points[0]!.s, end - at);
  straight(points, at, exact);
  // The mean of a moment before and a moment after: on a straight piece that is the way itself.
  straight(points, at - wide, before);
  straight(points, at + wide, after);
  const dx = (before.x + after.x) / 2 - exact.x,
    dy = (before.y + after.y) / 2 - exact.y,
    dh = (before.h + after.h) / 2 - exact.h,
    off = Math.hypot(dx, dy, dh),
    k = off > most ? most / off : 1;
  out.x = exact.x + dx * k;
  out.y = exact.y + dy * k;
  out.h = exact.h + dh * k;
  return out;
}

/** The server counts even speed. A load gathers way and slows down on the same line, and is at both ends
 * when the server says so: the second of the way that is drawn for this second. */
export function gently(points: readonly WayPoint[], s: number) {
  const first = points[0]!,
    last = points[points.length - 1]!;
  let from = first.s,
    to = last.s;
  for (const p of points) {
    if (p.x !== first.x || p.y !== first.y) break;
    from = p.s;
  }
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i]!;
    if (p.x !== last.x || p.y !== last.y) break;
    to = p.s;
  }
  const all = to - from,
    u = s - from;
  if (all <= 0 || u <= 0 || u >= all) return s;
  const w = Math.min(0.45, 0.35 * all),
    v = all / (all - w),
    left = all - u;
  return (
    from +
    (u < w
      ? (v * u * u) / (2 * w)
      : left < w
        ? all - (v * left * left) / (2 * w)
        : v * (u - w / 2))
  );
}

/** When a load in the ship sets off again for a crate in another room: the second of its way at which it
 * leaves the place where it was put down. `undefined`: it is not on such a leg. */
export function setsOff(points: readonly WayPoint[]) {
  for (let i = points.length - 2; i > 0; i--) {
    const a = points[i - 1]!,
      b = points[i]!;
    if (a.x === b.x && a.y === b.y) return b.s;
  }
  return undefined;
}
/** The way ends with setting down. Where a hold has no free deck, a load hangs in it until there is air
 * again: its way ends there for now, without this. */
export function setsDown(points: readonly WayPoint[]) {
  const a = points[points.length - 2],
    b = points[points.length - 1]!;
  return !!a && a.x === b.x && a.y === b.y;
}
/** The second of the way at which a load is over the place where it goes. */
export function arrives(points: readonly WayPoint[]) {
  let i = points.length - 1;
  const { x, y } = points[i]!;
  while (i > 0 && points[i - 1]!.x === x && points[i - 1]!.y === y) i--;
  return points[i]!.s;
}
