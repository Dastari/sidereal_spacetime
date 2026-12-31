/** Finds the lamps of a kit piece that shine enough for a soft edge. */
import type { Point3, StationGlow } from "../station/geometry";

interface GlowPart {
  slot: StationGlow["slot"];
  paint?: string;
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
}
export type StationKitGlow = Omit<StationGlow, "row"> & { paint?: string };
/** Smaller lights are dots on a panel; larger surfaces are screens and floors. */
const SMALLEST_M = 0.2,
  WIDEST_M = 0.7;

const cross = (a: Point3, b: Point3): Point3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v: Point3): Point3 => {
  const n = Math.hypot(...v) || 1;
  return [v[0] / n, v[1] / n, v[2] / n];
};

/** Letters and pictures: a soft edge would only blur them. */
const READ = new Set(["den:board", "den:screen"]);

export function stationKitGlows(parts: readonly GlowPart[]): StationKitGlow[] {
  return parts
    .filter(
      ({ slot, paint }) =>
        (slot === "emit_a" || slot === "emit_b") && !READ.has(paint ?? ""),
    )
    .flatMap((part) =>
      surfaces(part).flatMap((triangles) => {
        const glow = cardOf(triangles);
        return glow ? [{ ...glow, slot: part.slot, paint: part.paint }] : [];
      }),
    );
}

type Triangle = [Point3, Point3, Point3];
/** Triangles that touch belong to one lamp. */
function surfaces({ positions, indices }: GlowPart): Triangle[][] {
  const known = new Map<number, number>(),
    parent: number[] = [];
  const top = (i: number): number =>
    parent[i] === i ? i : (parent[i] = top(parent[i]!));
  const point = (i: number): Point3 => [
    positions[i * 3]!,
    positions[i * 3 + 1]!,
    positions[i * 3 + 2]!,
  ];
  /** 2 mm apart is the same, up to 130 m from the middle of the piece. */
  const step = (at: number) => Math.round(positions[at]! * 500) + 0x10000;
  const place = (i: number) => {
    const key =
      (step(i * 3) * 0x20000 + step(i * 3 + 1)) * 0x20000 + step(i * 3 + 2);
    let found = known.get(key);
    if (found === undefined) {
      known.set(key, (found = parent.length));
      parent.push(found);
    }
    return found;
  };
  for (let i = 0; i < indices.length; i += 3) {
    const a = place(indices[i]!);
    for (const j of [1, 2]) parent[top(place(indices[i + j]!))] = top(a);
  }
  const out = new Map<number, Triangle[]>();
  for (let i = 0; i < indices.length; i += 3) {
    const key = top(place(indices[i]!)),
      triangle = [0, 1, 2].map((j) => point(indices[i + j]!)) as Triangle;
    const same = out.get(key);
    if (same) same.push(triangle);
    else out.set(key, [triangle]);
  }
  return [...out.values()];
}

function cardOf(
  triangles: readonly Triangle[],
): Pick<StationGlow, "at" | "u" | "v" | "round"> | undefined {
  // The side with the largest surface is the one that shines.
  const sides = new Map<string, { normal: Point3; area: number }>();
  let whole = 0;
  for (const [a, b, c] of triangles) {
    const n = cross(
        [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
        [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
      ),
      area = Math.hypot(...n) / 2;
    if (area < 1e-7) continue;
    const normal = unit(n),
      key = normal.map((v) => Math.round(v * 5)).join(),
      side = sides.get(key);
    whole += area;
    if (side) side.area += area;
    else sides.set(key, { normal, area });
  }
  if (!sides.size) return undefined;
  // Equal sides: the top first, then the front.
  const rank = ({ normal, area }: { normal: Point3; area: number }) =>
      area * (1 + 0.03 * normal[2] - 0.02 * normal[1]),
    { normal, area } = [...sides.values()].reduce((a, b) =>
      rank(b) > rank(a) ? b : a,
    );
  const points = triangles.flat(),
    e1 = unit(cross(Math.abs(normal[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], normal)),
    e2 = cross(normal, e1);
  // Along the lamp, also for a strip that lies askew.
  const flat = points.map((p) => [dot(p, e1), dot(p, e2)] as const),
    mean = [0, 1].map((k) => flat.reduce((s, p) => s + p[k]!, 0) / flat.length);
  let [xx, yy, xy] = [0, 0, 0];
  for (const [x, y] of flat) {
    xx += (x - mean[0]!) ** 2;
    yy += (y - mean[1]!) ** 2;
    xy += (x - mean[0]!) * (y - mean[1]!);
  }
  const askew = Math.abs(xy) > 0.2 * Math.max(xx, yy),
    turn = askew ? 0.5 * Math.atan2(2 * xy, xx - yy) : 0,
    [c, s] = [Math.cos(turn), Math.sin(turn)],
    u = e1.map((v, k) => v * c + e2[k]! * s) as Point3,
    v = e2.map((w, k) => w * c - e1[k]! * s) as Point3,
    span = (axis: Point3) => {
      let [least, most] = [Infinity, -Infinity];
      for (const p of points) {
        const m = dot(p, axis);
        if (m < least) least = m;
        if (m > most) most = m;
      }
      return [least, most] as const;
    },
    [u0, u1] = span(u),
    [v0, v1] = span(v),
    [n0, n1] = span(normal),
    [w, h] = [u1 - u0, v1 - v0],
    [short, long] = w < h ? [w, h] : [h, w];
  if (long < SMALLEST_M || short > WIDEST_M) return undefined;
  // Rings: a wide outline with little surface has no middle that shines.
  if (whole < short * long * 0.25) return undefined;
  const round = long < short * 1.7 && (n1 - n0 > 0.1 || area < whole * 0.45);
  const at = [0, 1, 2].map(
    (k) =>
      (u[k]! * (u0 + u1)) / 2 +
      (v[k]! * (v0 + v1)) / 2 +
      normal[k]! * (round ? (n0 + n1) / 2 : n1),
  ) as Point3;
  // Turned so that `u` x `v` points to where it shines.
  const [a, b] = w >= h ? [u, v] : [v, u.map((n) => -n) as Point3];
  return {
    at,
    u: a.map((k) => (k * long) / 2) as Point3,
    v: b.map((k) => (k * Math.max(short, 0.01)) / 2) as Point3,
    round,
  };
}
