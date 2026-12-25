/**
 * Ship and station structure as ordered layers (issue #509). A layer is one
 * prism with a role, convex or with a hollow side, in whole texels (1/16 m) of the wall, floor or roof
 * it belongs to. Later layers win, `void` carves. Two things are made from the
 * same list: the intact picture draws the prisms themselves with softened
 * edges, and a damaged place is drawn from the cells that are left.
 */
export const TEXELS = 16;
export type Pt2 = readonly [number, number];
export type StructureSlot =
  | "primary"
  | "secondary"
  | "accent"
  | "trim"
  | "metal"
  | "dark"
  | "emit_a"
  | "emit_b"
  | "glass";
export type StructureRole =
  | "core"
  | "frame"
  | "plate"
  | "service"
  | "floor"
  | "roof"
  | "doorframe"
  | "light"
  | "glass"
  | "void"
  /** Paint on the layer below: no cells of its own. */
  | "paint"
  /** A moving part, not structure: no cells. */
  | "leaf";
/** Where a wall, floor or roof lies: metres in the plan, radians. Along is +X,
 * across +Y (into the room, away from space), up +Z. */
export interface StructureFrame {
  x: number;
  y: number;
  turn: number;
}
export interface StructureLayer {
  part: string;
  role: StructureRole;
  slot: StructureSlot;
  shade?: number;
  /** Whose paint and light: a room, or "outside". */
  zone: string;
  /** The room wall or the door it belongs to: `door:` and its name. */
  run?: string;
  frame: StructureFrame;
  /** Direction of the prism. Corners are (along, across) for `up`,
   * (along, up) for `across` and (across, up) for `along`. */
  axis: "up" | "across" | "along";
  points: readonly Pt2[];
  from: number;
  to: number;
  /** Softened edge of both ends: inwards on the face, and along the prism.
   * For the eye only, always less than a texel; the cells do not know it. */
  soft?: readonly [number, number];
  /** How far the picture goes beyond `from` and `to`, so that two faces never lie
   * in one plane. For the eye only, like `soft`. */
  proud?: readonly [number, number];
  /** Only for `along`: how far each end moves for every texel across, so that two
   * strips meet cleanly in a corner. */
  mitre?: readonly [number, number];
  /** A lamp without a soft halo of its own: short parts of one long line. */
  glow?: false;
  /** Kind of plate its detail maps show: louvres, a hatch, a deck. For the eye only. */
  skin?: string;
  /** The plate before anything was cut from it, low and high corner in the plane of
   * `points`: a cut plate shows a part of its picture, not a squeezed one. */
  box?: readonly [number, number, number, number];
  /** It lies lower than what stands round it: its border is in their shade, texels. */
  sunk?: number;
  /** Room the floor lies in, low and high corner: it is darker beside the walls. */
  within?: readonly [number, number, number, number];
  /** Letters on it are read from the other side of the ship. */
  turned?: boolean;
  /** It belongs to a part that opens, and is drawn alone. */
  moves?: "hood";
  /** Not drawn: "<" and ">" the two ends, "|" the sides. */
  skip?: string;
  /** Sides that lie against another layer and are not drawn, by first corner. */
  hide?: readonly number[];
}
export interface StructureLamp {
  zone: string;
  /** Metres in the plan, height in metres. */
  at: [number, number, number];
  watts: number;
  slot: "emit_a" | "emit_b";
}

/** Plan metres of a point of a frame, in texels. */
export function toPlan(
  { x, y, turn }: StructureFrame,
  along: number,
  across: number,
): [number, number] {
  const c = Math.cos(turn) / TEXELS,
    s = Math.sin(turn) / TEXELS;
  return [x + along * c - across * s, y + along * s + across * c];
}
/** The corner `p` of a layer at `t` along its prism, as along, across, up. */
export function corner(
  axis: StructureLayer["axis"],
  p: Pt2,
  t: number,
): [number, number, number] {
  return axis === "up"
    ? [p[0], p[1], t]
    : axis === "across"
      ? [p[0], t, p[1]]
      : [t, p[0], p[1]];
}
/** Where an end of the prism lies at the corner `p`. */
export const endAt = (
  { axis, from, to, mitre }: StructureLayer,
  end: 0 | 1,
  p: Pt2,
) => (end ? to : from) + (mitre && axis === "along" ? mitre[end] * p[0] : 0);
/** Lowest and highest corner in plan texels. */
export function layerBounds(layer: StructureLayer) {
  const low = [Infinity, Infinity, Infinity],
    high = [-Infinity, -Infinity, -Infinity];
  for (const p of layer.points)
    for (const end of [0, 1] as const) {
      const [a, b, z] = corner(layer.axis, p, endAt(layer, end, p)),
        [x, y] = toPlan(layer.frame, a, b);
      [x * TEXELS, y * TEXELS, z].forEach((v, k) => {
        low[k] = Math.min(low[k]!, v);
        high[k] = Math.max(high[k]!, v);
      });
    }
  return { low, high };
}
function inside(points: readonly Pt2[], x: number, y: number) {
  let odd = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, ay] = points[i]!,
      [bx, by] = points[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
      odd = !odd;
  }
  return odd;
}
/** Twice the area to the left of the way from a over b to c. */
const turnsLeft = (a: Pt2, b: Pt2, c: Pt2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** Convex parts of a shape: itself, or triangles when a side of it is hollow. */
export function convexParts(points: readonly Pt2[]): (readonly Pt2[])[] {
  const n = points.length;
  if (
    points.every(
      (b, i) =>
        turnsLeft(points[(i + n - 1) % n]!, b, points[(i + 1) % n]!) >= -1e-6,
    )
  )
    return [points];
  const left = [...points],
    out: Pt2[][] = [];
  while (left.length > 3) {
    const m = left.length,
      ear = left.findIndex((b, i) => {
        const [a, c] = [left[(i + m - 1) % m]!, left[(i + 1) % m]!];
        return (
          turnsLeft(a, b, c) > 1e-9 &&
          left.every(
            (p) =>
              p === a ||
              p === b ||
              p === c ||
              turnsLeft(a, b, p) < 1e-9 ||
              turnsLeft(b, c, p) < 1e-9 ||
              turnsLeft(c, a, p) < 1e-9,
          )
        );
      });
    if (ear < 0) break;
    out.push([left[(ear + m - 1) % m]!, left[ear]!, left[(ear + 1) % m]!]);
    left.splice(ear, 1);
  }
  return [...out, left];
}
/** Do two sides of it cross? */
const crossed = (points: readonly Pt2[]) =>
  points.some((a, i) =>
    points.some((c, j) => {
      const n = points.length;
      if (j <= i + 1 || (j + 1) % n === i) return false;
      const [b, d] = [points[(i + 1) % n]!, points[(j + 1) % n]!];
      return (
        turnsLeft(a, b, c) * turnsLeft(a, b, d) < -1e-9 &&
        turnsLeft(c, d, a) * turnsLeft(c, d, b) < -1e-9
      );
    }),
  );
export function layerHolds(
  layer: StructureLayer,
  x: number,
  y: number,
  z: number,
) {
  const { frame, axis, points } = layer,
    c = Math.cos(frame.turn),
    s = Math.sin(frame.turn),
    dx = x - frame.x * TEXELS,
    dy = y - frame.y * TEXELS,
    along = dx * c + dy * s,
    across = dy * c - dx * s,
    [u, v, t] =
      axis === "up"
        ? [along, across, z]
        : axis === "across"
          ? [along, z, across]
          : [across, z, along];
  return (
    t > endAt(layer, 0, [u, v]) &&
    t < endAt(layer, 1, [u, v]) &&
    inside(points, u, v)
  );
}

/** Cells `[x0, y0, z0, x1, y1, z1)` in whole plan texels. */
export type CellBox = [number, number, number, number, number, number];
export interface StructureCell {
  layer: StructureLayer;
}
export const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** The cells of a box: what every layer leaves there, last one wins. No size
 * limit: only the box that is asked for is worked out. */
export function sampleLayers(
  layers: readonly StructureLayer[],
  [x0, y0, z0, x1, y1, z1]: CellBox,
) {
  const cells = new Map<string, StructureCell>();
  for (const layer of layers) {
    if (["paint", "leaf"].includes(layer.role)) continue;
    const { low, high } = layerBounds(layer),
      from = [x0, y0, z0].map((v, k) =>
        Math.max(v, Math.floor(low[k]! + 1e-6)),
      ),
      to = [x1, y1, z1].map((v, k) => Math.min(v, Math.ceil(high[k]! - 1e-6)));
    for (let x = from[0]!; x < to[0]!; x++)
      for (let y = from[1]!; y < to[1]!; y++)
        for (let z = from[2]!; z < to[2]!; z++)
          if (layerHolds(layer, x + 0.5, y + 0.5, z + 0.5)) {
            const key = cellKey(x, y, z);
            if (layer.role === "void") cells.delete(key);
            else cells.set(key, { layer });
          }
  }
  return cells;
}

/** What is wrong with a list of layers; empty when it can be built. */
export function layerErrors(layers: readonly StructureLayer[]) {
  const errors: string[] = [];
  for (const layer of layers) {
    const { part, points, from, to, soft, role, axis } = layer,
      say = (text: string) => errors.push(`${part}: ${text}`);
    let area = 0;
    points.forEach(([x, y], i) => {
      const [u, v] = points[(i + 1) % points.length]!;
      area += (x * v - u * y) / 2;
    });
    if (!(from < to)) say("is empty");
    if (points.length < 3 || area <= 0) say("corners do not turn left");
    if (points.length > 3 && crossed(points)) say("crosses itself");
    if (role === "paint" || role === "leaf") continue;
    // A lamp stands out by less than a texel; a sloped side of the hull is as
    // long as it is. Every thickness and height is whole.
    if (
      role !== "light" &&
      axis !== "along" &&
      (!Number.isInteger(from) || !Number.isInteger(to))
    )
      say("does not start and end on the lattice");
    if (layer.proud?.some((by) => Math.abs(by) >= 0.5)) say("stands too proud");
    if (soft && (soft[0] >= 1 || soft[1] > 1)) say("is softened by a texel");
  }
  return errors;
}
