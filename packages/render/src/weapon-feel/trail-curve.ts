import { Vector3 } from "@babylonjs/core/Maths/math.vector";

export interface TrailPoint {
  at: Vector3;
  /** When it was there, seconds. */
  time: number;
}
export interface CurvePoint extends TrailPoint {
  /** Unit direction of the curve here. */
  way: Vector3;
}
/** A piece turns no more than this (radians), and is no longer than this (metres). */
const TURN = 0.07;
const PIECE_M = 0.2;
/** The curve is first read this finely (metres), then thinned out. */
const FINE_M = 0.03;

const gap = (a: Vector3, b: Vector3) =>
  Math.max(1e-3, Math.sqrt(Vector3.Distance(a, b)));
const mix = (a: Vector3, b: Vector3, from: number, to: number, t: number) =>
  Vector3.Lerp(a, b, (t - from) / (to - from));

/**
 * A smooth curve through points read once a frame: Catmull-Rom by the root of the distance, which
 * neither loops nor overshoots when the points are unevenly spaced. The result has its points where
 * the curve turns, so a long bend between two frames is as round as a slow one.
 */
export function trailCurve(
  points: readonly TrailPoint[],
  maxPieces: number,
): CurvePoint[] {
  const n = points.length;
  if (n < 2) return [];
  /** Beyond an end the path goes on bending as it did. */
  const beyond = (end: Vector3, next: Vector3, after?: Vector3) => {
    const step = end.subtract(next);
    return after
      ? end.add(step.scale(2)).subtractInPlace(next.subtract(after))
      : end.add(step);
  };
  const place = (i: number) =>
    i < 0
      ? beyond(points[0].at, points[1].at, points[2]?.at)
      : i >= n
        ? beyond(points[n - 1].at, points[n - 2].at, points[n - 3]?.at)
        : points[i].at;
  const fine: TrailPoint[] = [points[0]];
  for (let i = 0; i + 1 < n; i++) {
    const [a, b, c, d] = [place(i - 1), place(i), place(i + 1), place(i + 2)];
    const t1 = gap(a, b),
      t2 = t1 + gap(b, c),
      t3 = t2 + gap(c, d);
    const steps = Math.min(
      40,
      Math.max(2, Math.ceil(Vector3.Distance(b, c) / FINE_M)),
    );
    for (let k = 1; k <= steps; k++) {
      const part = k / steps,
        t = t1 + (t2 - t1) * part;
      const ab = mix(a, b, 0, t1, t),
        bc = mix(b, c, t1, t2, t),
        cd = mix(c, d, t2, t3, t);
      fine.push({
        at: mix(mix(ab, bc, 0, t2, t), mix(bc, cd, t1, t3, t), t1, t2, t),
        time: points[i].time + (points[i + 1].time - points[i].time) * part,
      });
    }
  }
  const last = fine.length - 1;
  const ways = fine.map((_, i) =>
    fine[Math.min(last, i + 1)].at
      .subtract(fine[Math.max(0, i - 1)].at)
      .normalize(),
  );
  /** How much of a piece each step uses up. */
  const cost = fine.map((p, i) =>
    i
      ? Math.acos(Math.min(1, Vector3.Dot(ways[i - 1], ways[i]))) / TURN +
        Vector3.Distance(fine[i - 1].at, p.at) / PIECE_M
      : 0,
  );
  const pieces = Math.min(
    maxPieces,
    last,
    Math.max(1, Math.ceil(cost.reduce((a, b) => a + b, 0))),
  );
  const share = cost.reduce((a, b) => a + b, 0) / pieces;
  const out: CurvePoint[] = [{ ...fine[0], way: ways[0] }];
  let used = 0;
  for (let i = 1; i <= last; i++) {
    used += cost[i];
    // The last piece always reaches the end.
    if (i < last && used < share * out.length - 1e-9) continue;
    if (i < last && out.length >= pieces) continue;
    out.push({ ...fine[i], way: ways[i] });
  }
  return out;
}
