import type { StationPoint, StationRect } from "@sidereal/content/station-plan";

/** A thing on the floor: middle, width, depth, and how it is turned in degrees. */
export type FloorThing = readonly [
  x: number,
  y: number,
  width: number,
  depth: number,
  turnDeg: number,
];
/** The middle of a line keeps this far from a wall: a metre of free floor beside its paint. */
export const LINE_OFF_WALL_M = 1.4;
/** And this far from what stands about: its paint is 0.74 m wide. */
export const LINE_OFF_THING_M = 0.45;
/** What a metre costs more beside a wall and under a thing, and a turn, in metres. */
const WALL = 4,
  THING = 14,
  TURN = 4;

/**
 * Square ways over the open floor of one room to one place, from wherever somebody comes in: off the
 * walls, round what stands there, with few turns. There is always one, however full the room is.
 * One search serves every start, so ways that meet run on as one.
 */
export function openFloor(
  [x0, y0, x1, y1]: StationRect,
  things: readonly FloorThing[],
  goal: StationPoint,
  starts: readonly StationPoint[],
) {
  const near = things.map(([x, y, w, d, turn]) => {
    const a = (turn * Math.PI) / 180;
    return [
      x,
      y,
      w / 2 + LINE_OFF_THING_M,
      d / 2 + LINE_OFF_THING_M,
      Math.cos(a),
      Math.sin(a),
    ] as const;
  });
  /** What a metre along x or y costs here. */
  const cost = (x: number, y: number, along: 0 | 1) => {
    const off = along ? Math.min(x - x0, x1 - x) : Math.min(y - y0, y1 - y);
    let sum = off < LINE_OFF_WALL_M - 0.01 ? 1 + WALL : 1;
    for (const [tx, ty, w, d, c, s] of near) {
      const dx = x - tx,
        dy = y - ty;
      if (Math.abs(dx) + Math.abs(dy) > (w + d) * 1.5) continue;
      if (Math.abs(dx * c + dy * s) < w && Math.abs(dy * c - dx * s) < d) {
        sum += THING;
        break;
      }
    }
    return sum;
  };
  const step = (x1 - x0) * (y1 - y0) > 400 ? 1 : 0.5;
  /** Lines to walk on: every metre, just off the walls, and those of the two ends. */
  const lines = (from: number, to: number, i: 0 | 1) => {
    const own = [
      goal[i],
      ...starts.map((p) => p[i]),
      ...(to - from > LINE_OFF_WALL_M * 2
        ? [from + LINE_OFF_WALL_M, to - LINE_OFF_WALL_M]
        : [(from + to) / 2]),
    ];
    for (let v = from + step; v < to; v += step)
      if (own.every((o) => Math.abs(o - v) > 0.2)) own.push(v);
    return [...new Set(own)].sort((a, b) => a - b);
  };
  const xs = lines(x0, x1, 0),
    ys = lines(y0, y1, 1),
    n = xs.length,
    // A place and the way one goes on from it: along x or along y.
    best = new Float64Array(n * ys.length * 2).fill(Infinity),
    next = new Int32Array(best.length).fill(-1),
    done = new Uint8Array(best.length),
    heap: [cost: number, state: number][] = [];
  const push = (entry: [number, number]) => {
    let i = heap.push(entry) - 1;
    while (i) {
      const up = (i - 1) >> 1;
      if (heap[up]![0] <= entry[0]) break;
      heap[i] = heap[up]!;
      i = up;
    }
    heap[i] = entry;
  };
  const pop = () => {
    const top = heap[0]!,
      last = heap.pop()!;
    if (!heap.length) return top;
    let i = 0;
    for (;;) {
      let j = i * 2 + 1;
      if (j >= heap.length) break;
      if (j + 1 < heap.length && heap[j + 1]![0] < heap[j]![0]) j++;
      if (heap[j]![0] >= last[0]) break;
      heap[i] = heap[j]!;
      i = j;
    }
    heap[i] = last;
    return top;
  };
  const place = ([x, y]: StationPoint) => ys.indexOf(y) * n + xs.indexOf(x);
  const relax = (state: number, value: number, onward: number) => {
    if (value >= best[state]!) return;
    best[state] = value;
    next[state] = onward;
    push([value, state]);
  };
  for (const along of [0, 1]) relax(place(goal) * 2 + along, 0, -1);
  // Done when every start is reached.
  const wanted = new Set(starts.map(place));
  while (heap.length && wanted.size) {
    const [value, state] = pop();
    if (done[state]) continue;
    done[state] = 1;
    const along = (state & 1) as 0 | 1,
      at = state >> 1,
      [i, j] = [at % n, Math.floor(at / n)];
    wanted.delete(at);
    relax(state ^ 1, value + TURN, state);
    for (const side of [-1, 1]) {
      const [a, b] = along ? [i, j + side] : [i + side, j];
      if (a < 0 || b < 0 || a >= n || b >= ys.length) continue;
      const other = b * n + a;
      if (done[other * 2 + along]) continue;
      const [ax, ay, bx, by] = [xs[i]!, ys[j]!, xs[a]!, ys[b]!],
        long = Math.abs(bx - ax) + Math.abs(by - ay),
        part = (k: number) =>
          cost(ax + (bx - ax) * k, ay + (by - ay) * k, along);
      relax(
        other * 2 + along,
        value + (long * (part(0.25) + part(0.75))) / 2,
        state,
      );
    }
  }
  /** The corners of the way from here. */
  return (from: StationPoint): StationPoint[] => {
    const at = place(from) * 2,
      out: StationPoint[] = [from];
    let state = best[at]! <= best[at + 1]! ? at : at + 1;
    for (let to = next[state]!; to >= 0; to = next[(state = to)]!)
      // Turned here.
      if (to >> 1 === state >> 1)
        out.push([xs[(to >> 1) % n]!, ys[Math.floor((to >> 1) / n)]!]);
    out.push(goal);
    return out.filter(
      ([x, y], i) => !i || x !== out[i - 1]![0] || y !== out[i - 1]![1],
    );
  };
}
