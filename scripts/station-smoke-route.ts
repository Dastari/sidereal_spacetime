/** Straight on where nothing stands in the way, otherwise round the furniture, as a player walks. */
import type { StationPoint } from "../packages/content/src/station-plan";
import type { CompiledStation } from "../packages/sim/src/station-structure";

const CELL_M = 0.25,
  /** A person's radius and a little room. */
  CLEAR_M = 0.55,
  /** Straight on, a wall nearer than this stops them. */
  BODY_M = 0.35,
  AROUND_M = 8;
type P = readonly [number, number];

const toSegment = (p: P, a: P, b: P) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    t = Math.max(
      0,
      Math.min(
        1,
        ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1),
      ),
    );
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
function toPolygon(p: P, polygon: readonly StationPoint[]) {
  let inside = false,
    best = Infinity;
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    best = Math.min(best, toSegment(p, a, b));
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  });
  return inside ? 0 : best;
}

export function roundFurniture(
  station: CompiledStation,
  deckNumber: number,
  from: P,
  to: P,
): P[] {
  const deck = station.decks.get(deckNumber)!,
    left = Math.min(from[0], to[0]) - AROUND_M,
    low = Math.min(from[1], to[1]) - AROUND_M,
    right = Math.max(from[0], to[0]) + AROUND_M,
    high = Math.max(from[1], to[1]) + AROUND_M;
  const near = (points: readonly StationPoint[]) =>
    points.some((p) => p[0] > left && p[1] > low) &&
    points.some((p) => p[0] < right && p[1] < high);
  const things = deck.blockers.filter((b) => near(b.polygon)),
    // A window stops a person as a wall does.
    walls = [...deck.walls, ...deck.openings.filter((o) => !o.passable)].filter(
      (w) => near([w.a, w.b]),
    ),
    links = deck.links.filter(
      ({ polygon }) =>
        near(polygon) && toPolygon(from, polygon) && toPolygon(to, polygon),
    );
  const hits = (p: P) =>
    things.some(({ polygon }) => toPolygon(p, polygon) < CLEAR_M);
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]),
    steps = Math.ceil(length / 0.1);
  let clear = true;
  for (let i = 0; i <= steps && clear; i++) {
    const p: P = [
      from[0] + ((to[0] - from[0]) * i) / (steps || 1),
      from[1] + ((to[1] - from[1]) * i) / (steps || 1),
    ];
    clear =
      !hits(p) &&
      // Where they stand now, and where they stop, may be close to a wall.
      (i * 0.1 < BODY_M ||
        length - i * 0.1 < BODY_M ||
        !walls.some(({ a, b }) => toSegment(p, a, b) < BODY_M));
  }
  if (clear) return [to];

  const wide = Math.ceil((right - left) / CELL_M),
    tall = Math.ceil((high - low) / CELL_M),
    at = (n: number): P => [
      left + (n % wide) * CELL_M,
      low + Math.floor(n / wide) * CELL_M,
    ];
  const free = new Map<number, boolean>();
  const open = (n: number) => {
    let ok = free.get(n);
    if (ok === undefined) {
      const p = at(n);
      ok =
        !hits(p) &&
        !walls.some(({ a, b }) => toSegment(p, a, b) < CLEAR_M) &&
        !links.some(({ polygon }) => toPolygon(p, polygon) < CLEAR_M);
      free.set(n, ok);
    }
    return ok;
  };
  const cellOf = (p: P) =>
    Math.round((p[1] - low) / CELL_M) * wide +
    Math.round((p[0] - left) / CELL_M);
  // Breadth first from the start; the end is the reached cell nearest to the target.
  let start = cellOf(from);
  if (!open(start)) {
    // Beside a wall or a seat: begin at the nearest free place.
    let near = Infinity;
    const here = start;
    for (let y = -4; y <= 4; y++)
      for (let x = -4; x <= 4; x++) {
        const n = here + y * wide + x,
          p = at(n),
          d = Math.hypot(p[0] - from[0], p[1] - from[1]);
        if (d < near && open(n)) [start, near] = [n, d];
      }
  }
  const before = new Map([[start, start]]),
    queue = [start];
  let end = start,
    best = length;
  for (let i = 0; i < queue.length && best > CELL_M; i++) {
    const n = queue[i]!,
      p = at(n),
      d = Math.hypot(p[0] - to[0], p[1] - to[1]);
    if (d < best) [end, best] = [n, d];
    const x = n % wide,
      y = Math.floor(n / wide);
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ] as const) {
      const next = ny * wide + nx;
      if (nx < 0 || ny < 0 || nx >= wide || ny >= tall) continue;
      if (before.has(next) || !open(next)) continue;
      before.set(next, n);
      queue.push(next);
    }
  }
  const route: P[] = [];
  for (let n = end; n !== start; n = before.get(n)!) route.unshift(at(n));
  // Keep the corners only.
  return route.filter((p, i) => {
    const a = route[i - 1],
      b = route[i + 1];
    return (
      !a || !b || b[0] - p[0] !== p[0] - a[0] || b[1] - p[1] !== p[1] - a[1]
    );
  });
}

/**
 * A held step can carry us past the foot before the next position arrives.
 * Check the line on every step. Outside the rails, back away from the hull
 * before crossing to the middle. A collar has no such turn.
 */
export function boardingStep(at: P, home: P, foot?: P): P {
  if (foot) {
    const dx = foot[0] - home[0],
      dy = foot[1] - home[1],
      length = Math.hypot(dx, dy),
      outX = dx / length,
      outY = dy / length,
      x = foot[0] - at[0],
      y = foot[1] - at[1];
    if (Math.abs(x * outY - y * outX) > 0.2) {
      if (x * outX + y * outY > 0.2) return [outX, outY];
      const scale = Math.max(1.2, Math.hypot(x, y));
      return [x / scale, y / scale];
    }
  }
  const x = home[0] - at[0],
    y = home[1] - at[1],
    length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}
