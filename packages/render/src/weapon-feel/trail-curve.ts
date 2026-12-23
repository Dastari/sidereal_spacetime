import { Vector3 } from "@babylonjs/core/Maths/math.vector";

export interface TrailPoint {
  at: Vector3;
  /** When it was there, seconds. */
  time: number;
}
/** Pieces are about this long, so a hand's turn never shows as a corner. */
const PIECE_M = 0.05;

/**
 * A smooth curve through points read once a frame: Catmull-Rom by the root of the distance, which
 * neither loops nor overshoots when the points are unevenly spaced. Passes through every point given.
 */
export function trailCurve(
  points: readonly TrailPoint[],
  maxPieces: number,
): TrailPoint[] {
  const n = points.length;
  if (n < 2) return [...points];
  const lengths = points
    .slice(1)
    .map((p, i) => Vector3.Distance(points[i].at, p.at));
  const total = lengths.reduce((a, b) => a + b, 0);
  const piece = Math.max(PIECE_M, total / Math.max(1, maxPieces - n + 1));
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
  const gap = (a: Vector3, b: Vector3) =>
    Math.max(1e-3, Math.sqrt(Vector3.Distance(a, b)));
  const mix = (a: Vector3, b: Vector3, from: number, to: number, t: number) =>
    Vector3.Lerp(a, b, (t - from) / (to - from));
  const out: TrailPoint[] = [points[0]];
  for (let i = 0; i + 1 < n; i++) {
    const [a, b, c, d] = [place(i - 1), place(i), place(i + 1), place(i + 2)];
    const t1 = gap(a, b),
      t2 = t1 + gap(b, c),
      t3 = t2 + gap(c, d);
    const count = Math.max(1, Math.ceil(lengths[i] / piece - 1e-6));
    for (let k = 1; k < count; k++) {
      const part = k / count,
        t = t1 + (t2 - t1) * part;
      const ab = mix(a, b, 0, t1, t),
        bc = mix(b, c, t1, t2, t),
        cd = mix(c, d, t2, t3, t);
      out.push({
        at: mix(mix(ab, bc, 0, t2, t), mix(bc, cd, t1, t3, t), t1, t2, t),
        time: points[i].time + (points[i + 1].time - points[i].time) * part,
      });
    }
    out.push(points[i + 1]);
  }
  return out;
}
