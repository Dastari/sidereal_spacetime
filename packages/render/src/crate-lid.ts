/**
 * A closed crate, opened: its own lid with the frame, or two leaves out of its front, and a lined
 * hollow where the solid block was. Made on the spot from the parts the model is built of, so every
 * crate opens in its own colours and wear. Pure geometry, metres.
 */
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";

/** Positions, normals and colours (four numbers for each corner) of one closed crate. */
export interface CrateShape {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  colors: ArrayLike<number>;
  /** Role and shade of each corner (`freight-paint.ts`), or its place on the prints. */
  uvs?: ArrayLike<number>;
  indices: ArrayLike<number>;
}
/** `lid`: up, about its far edge. `front`: two leaves outwards, for one that something stands on, or
 * whose lid is too high. */
export type CrateWay = "lid" | "front";
export interface Leaf {
  data: VertexData;
  /** Turns about this line: a point of it, and the direction in which it opens. */
  hinge: readonly [x: number, y: number, z: number];
  axis: "x" | "y";
  /** Radians when it is open. */
  opens: number;
}
/** The room inside, in the same frame. Its front is at +z. */
export interface Hollow {
  min: readonly [x: number, y: number, z: number];
  max: readonly [x: number, y: number, z: number];
}
export interface OpenedCrate {
  way: CrateWay;
  rest: VertexData;
  leaves: Leaf[];
  hollow: Hollow;
}

/** The frame with the panels of the top begins so far under it. */
const LID = 0.135,
  /** The top edge of the lining: right under the lid. */
  RIM = 0.128,
  /** From the outside to the lining, and its thickness. */
  WALL = 0.066,
  LINING = 0.036,
  FLOOR = 0.1,
  /** The front with its fittings is so thick; the frame around it stays. */
  FRONT = 0.097,
  SILL = 0.11,
  JAMB = 0.092;
/** Higher than this nobody lifts a load over the edge. */
export const LID_MOST_M = 1.15;

export type Box = readonly [
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
];
export interface Part {
  triangles: number[];
  box: [number, number, number, number, number, number];
}

/** The closed parts that the model is put together from. */
export function partsOf(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
) {
  const same = new Map<string, number>(),
    of = new Int32Array(positions.length / 3);
  for (let v = 0; v < of.length; v++) {
    const key = [0, 1, 2]
      .map((k) => Math.round(positions[v * 3 + k]! * 2e4))
      .join();
    let first = same.get(key);
    if (first === undefined) same.set(key, (first = v));
    of[v] = first;
  }
  const up = Int32Array.from(of),
    top = (v: number) => {
      while (up[v] !== v) v = up[v] = up[up[v]!]!;
      return v;
    };
  for (let i = 0; i < indices.length; i += 3) {
    const a = top(of[indices[i]!]!);
    up[top(of[indices[i + 1]!]!)] = a;
    up[top(of[indices[i + 2]!]!)] = a;
  }
  const parts = new Map<number, Part>();
  for (let i = 0; i < indices.length; i += 3) {
    const id = top(of[indices[i]!]!);
    let part = parts.get(id);
    if (!part)
      parts.set(
        id,
        (part = {
          triangles: [],
          box: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
        }),
      );
    part.triangles.push(i);
    for (let n = 0; n < 3; n++)
      for (let k = 0; k < 3; k++) {
        const p = positions[indices[i + n]! * 3 + k]!;
        part.box[k] = Math.min(part.box[k]!, p);
        part.box[k + 3] = Math.max(part.box[k + 3]!, p);
      }
  }
  return [...parts.values()];
}

export type Corner = number[];
/** Corners are twelve numbers: place, side, colour, role and shade. */
const SIZE = 12;
/** A colour, and its role if the paint of the crate decides on it. */
export type Tint = readonly number[] & { role?: number };
const roleOf = ({ role = 0 }: Tint, light: number) =>
  role ? [role, 1 - Math.min(1, light) ** (1 / 2.2)] : [0, 0];
export class Solid {
  private readonly corners: number[] = [];
  triangle(...points: Corner[]) {
    for (const p of points) this.corners.push(...p);
  }
  /** `shade`: the light that is left at this height. */
  box(
    [x0, y0, z0, x1, y1, z1]: Box,
    tint: Tint,
    shade: (y: number) => number = () => 1,
  ) {
    const [r, g, b] = tint;
    const lo = [x0, y0, z0],
      hi = [x1, y1, z1];
    for (let axis = 0; axis < 3; axis++)
      for (const side of [-1, 1]) {
        const u = (axis + 1) % 3,
          v = (axis + 2) % 3;
        const corner = (a: number, c: number) => {
          const p = [0, 0, 0],
            n = [0, 0, 0];
          p[axis] = side < 0 ? lo[axis]! : hi[axis]!;
          p[u] = a ? hi[u]! : lo[u]!;
          p[v] = c ? hi[v]! : lo[v]!;
          n[axis] = side;
          const light = shade(p[1]!);
          return [
            ...[...p, ...n, r! * light, g! * light, b! * light, 1],
            ...roleOf(tint, light),
          ];
        };
        const q = [corner(0, 0), corner(1, 0), corner(1, 1), corner(0, 1)];
        if (side < 0) q.reverse();
        this.triangle(q[0]!, q[1]!, q[2]!);
        this.triangle(q[0]!, q[2]!, q[3]!);
      }
  }
  /** One flat side, seen from where its normal points. */
  sheet(
    points: readonly (readonly [number, number, number])[],
    normal: readonly [number, number, number],
    tint: Tint,
    shade: (y: number) => number = () => 1,
  ) {
    const [r, g, b] = tint;
    const [p, q, s] = points as unknown as [Corner, Corner, Corner],
      u = [0, 1, 2].map((k) => q[k]! - p[k]!),
      v = [0, 1, 2].map((k) => s[k]! - q[k]!),
      way = [0, 1, 2].reduce((sum, k) => {
        const [m, n] = [(k + 1) % 3, (k + 2) % 3] as const;
        return sum + (u[m]! * v[n]! - u[n]! * v[m]!) * normal[k]!;
      }, 0),
      corners = points.map((at): Corner => {
        const light = shade(at[1]);
        return [
          ...[...at, ...normal, r! * light, g! * light, b! * light, 1],
          ...roleOf(tint, light),
        ];
      });
    if (way < 0) corners.reverse();
    for (let k = 2; k < corners.length; k++)
      this.triangle(corners[0]!, corners[k - 1]!, corners[k]!);
  }
  get empty() {
    return !this.corners.length;
  }
  data() {
    const out = new VertexData(),
      count = this.corners.length / SIZE,
      take = (from: number, size: number) => {
        const list = new Float32Array(count * size);
        for (let i = 0; i < count; i++)
          for (let k = 0; k < size; k++)
            list[i * size + k] = this.corners[i * SIZE + from + k]!;
        return list;
      };
    out.positions = take(0, 3);
    out.normals = take(3, 3);
    out.colors = take(6, 4);
    out.uvs = take(10, 2);
    out.indices = Uint32Array.from({ length: count }, (_, i) => i);
    return out;
  }
}

/** The part of a polygon on one side of x = at. */
function clip(points: Corner[], at: number, side: 1 | -1) {
  const out: Corner[] = [];
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length]!,
      a = (p[0]! - at) * side,
      b = (q[0]! - at) * side;
    if (a >= 0) out.push(p);
    if (a * b < 0) {
      const k = a / (a - b);
      out.push(p.map((n, j) => n + (q[j]! - n) * k));
    }
  });
  return out;
}

/** The mean colour of a part, weighted by its corners. */
function colourOf(shape: CrateShape, part: Part | undefined): Tint {
  const sum = [0, 0, 0];
  for (const i of part?.triangles ?? [])
    for (let n = 0; n < 3; n++)
      for (let k = 0; k < 3; k++)
        sum[k]! += shape.colors[shape.indices[i + n]! * 4 + k]!;
  const count = Math.max(1, (part?.triangles.length ?? 0) * 3);
  // The biggest part of a lid is of enamel.
  return Object.assign(
    sum.map((n) => n / count),
    { role: 1 },
  );
}
/** Lids beside each other, as they lie between the frames of a crate: from above. */
function panelsOf(boxes: readonly Box[]) {
  const panels: [x0: number, z0: number, x1: number, z1: number][] = [];
  for (const [x0, , z0, x1, , z1] of boxes) {
    let own: (typeof panels)[number] = [x0, z0, x1, z1];
    for (let i = panels.length - 1; i >= 0; i--) {
      const p = panels[i]!;
      if (p[0] > own[2] || own[0] > p[2] || p[1] > own[3] || own[1] > p[3])
        continue;
      own = [
        ...[Math.min(p[0], own[0]), Math.min(p[1], own[1])],
        ...[Math.max(p[2], own[2]), Math.max(p[3], own[3])],
      ] as typeof own;
      panels.splice(i, 1);
      i = panels.length;
    }
    panels.push(own);
  }
  return panels;
}
const volume = ([x0, y0, z0, x1, y1, z1]: ArrayLike<number> & Box) =>
  (x1 - x0) * (y1 - y0) * (z1 - z0);

/** Dark lining, its ribs and its lighter edge, linear light. */
export const DARK = [0.028, 0.034, 0.045],
  RIB = [0.085, 0.1, 0.13],
  EDGE = [0.2, 0.235, 0.3];

/**
 * `size`: width, height and depth of the closed crate around the middle of its underside, front at +z.
 * `door`: where the leaves are, for a wide one with two bays. Undefined for one without a hollow, like
 * a tank.
 */
export function openCrate(
  shape: CrateShape,
  [w, h, d]: readonly [number, number, number],
  way: CrateWay,
  door = 0,
): OpenedCrate | undefined {
  const parts = partsOf(shape.positions, shape.indices),
    // The solid block in the middle.
    fills = ({ box: [x0, y0, z0, x1, y1, z1] }: Part) =>
      x1 - x0 > w * 0.7 && y1 - y0 > h * 0.6 && z1 - z0 > d * 0.6;
  if (!parts.some(fills)) return undefined;
  const bays = w > 1.5 ? 2 : 1,
    bay = (w - 0.148) / bays,
    middle = bays === 1 ? 0 : (Math.sign(door) || 1) * (bay / 2),
    half = bays === 1 ? w / 2 - JAMB : bay / 2 - 0.02;
  const opens = ({ box: [x0, y0, z0, x1, y1] }: Part) =>
    way === "lid"
      ? y0 >= h - LID
      : z0 >= d / 2 - FRONT &&
        y0 >= SILL &&
        y1 <= h - SILL &&
        x0 >= middle - half &&
        x1 <= middle + half;
  const rest = new Solid(),
    sides = [new Solid(), new Solid()] as const;
  const corner = (v: number): Corner => [
    ...[0, 1, 2].map((k) => shape.positions[v * 3 + k]!),
    ...[0, 1, 2].map((k) => shape.normals[v * 3 + k]!),
    ...[0, 1, 2, 3].map((k) => shape.colors[v * 4 + k]!),
    ...[0, 1].map((k) => shape.uvs?.[v * 2 + k] ?? 0),
  ];
  const lids: Box[] = [];
  let paint: Part | undefined;
  for (const part of parts) {
    if (fills(part)) continue;
    const leaf = opens(part);
    if (leaf) lids.push(part.box);
    if (leaf && (!paint || volume(part.box) > volume(paint.box))) paint = part;
    for (const i of part.triangles) {
      const points = [0, 1, 2].map((n) => corner(shape.indices[i + n]!));
      if (!leaf || way === "lid") (leaf ? sides[0] : rest).triangle(...points);
      else
        ([-1, 1] as const).forEach((side, n) => {
          const cut = clip(points, middle, side);
          for (let k = 2; k < cut.length; k++)
            sides[n]!.triangle(cut[0]!, cut[k - 1]!, cut[k]!);
        });
    }
  }
  if (sides[0].empty) return undefined;
  const colour = colourOf(shape, paint);

  // The lining. The light goes with the depth.
  const x = w / 2 - WALL,
    z = d / 2 - WALL,
    ix = x - LINING,
    iz = z - LINING,
    rim = way === "lid" ? h - RIM : h - 0.07,
    front = way === "front",
    deep = (y: number) =>
      front
        ? 0.62
        : 0.3 + 0.7 * Math.max(0, (y - FLOOR) / (rim - FLOOR)) ** 1.4;
  rest.box([-x, FLOOR - 0.03, -z, x, FLOOR, z], RIB, () => 0.45);
  const wall = (box: Box) => {
    // In steps, so that the light falls off over the height.
    const [x0, y0, z0, x1, y1, z1] = box,
      steps = 3;
    for (let i = 0; i < steps; i++)
      rest.box(
        [
          x0,
          y0 + ((y1 - y0) * i) / steps,
          z0,
          x1,
          y0 + ((y1 - y0) * (i + 1)) / steps,
          z1,
        ],
        DARK,
        deep,
      );
  };
  wall([-x, FLOOR, -z, x, rim, -iz]);
  wall([-x, FLOOR, -iz, -ix, rim, iz]);
  wall([ix, FLOOR, -iz, x, rim, iz]);
  if (!front) wall([-x, FLOOR, iz, x, rim, z]);
  else rest.box([-x, rim - 0.03, -z, x, rim, z], DARK);
  // Ribs on the walls, a lighter edge around the top, runners on the floor.
  const ribs = (length: number, put: (at: number) => Box) => {
    const count = Math.max(1, Math.round(length / 0.28));
    for (let i = 0; i < count; i++)
      rest.box(put(((i + 0.5) / count - 0.5) * length), RIB, deep);
  };
  const top = rim - 0.05;
  ribs(2 * ix, (at) => [at - 0.022, FLOOR, -iz, at + 0.022, top, -iz + 0.012]);
  if (!front)
    ribs(2 * ix, (at) => [at - 0.022, FLOOR, iz - 0.012, at + 0.022, top, iz]);
  ribs(2 * iz, (at) => [-ix, FLOOR, at - 0.022, -ix + 0.012, top, at + 0.022]);
  ribs(2 * iz, (at) => [ix - 0.012, FLOOR, at - 0.022, ix, top, at + 0.022]);
  ribs(2 * ix, (at) => [
    at - 0.03,
    FLOOR,
    -iz + 0.03,
    at + 0.03,
    FLOOR + 0.012,
    iz - 0.03,
  ]);
  if (!front) {
    const line: Box[] = [
      [-ix, rim - 0.035, -iz, ix, rim - 0.012, -iz + 0.014],
      [-ix, rim - 0.035, iz - 0.014, ix, rim - 0.012, iz],
      [-ix, rim - 0.035, -iz, -ix + 0.014, rim - 0.012, iz],
      [ix - 0.014, rim - 0.035, -iz, ix, rim - 0.012, iz],
    ];
    for (const box of line) rest.box(box, colour);
  }

  const leaves: Leaf[] = [];
  if (!front) {
    // Its underside: a board, a cushion that sits in the rim, and two stays.
    const [lid] = sides,
      px = ix - 0.03,
      pz = iz - 0.03;
    for (const [x0, z0, x1, z1] of panelsOf(lids)) {
      const within = (x: number, z: number, gap: number) =>
        [
          ...[Math.max(-x, x0 + gap), Math.max(-z, z0 + gap)],
          ...[Math.min(x, x1 - gap), Math.min(z, z1 - gap)],
        ] as [number, number, number, number];
      const [a, c, b, e] = within(x, z, 0.008);
      lid.box([a, h - 0.118, c, b, h - 0.075, e], DARK, () => 1.6);
      const [f, g, i, j] = within(px, pz, 0.03),
        middle = (f + i) / 2;
      lid.box([f, h - 0.142, g, i, h - 0.118, j], colour, () => 0.7);
      for (const s of [-1, 1]) {
        const at = middle + s * (i - middle) * 0.62;
        lid.box(
          [at - 0.02, h - 0.15, g + 0.03, at + 0.02, h - 0.142, j - 0.03],
          EDGE,
        );
      }
    }
    leaves.push({
      data: lid.data(),
      // On its upper edge: open it stands over the crate and not in the wall behind it.
      hinge: [0, h, -d / 2],
      axis: "x",
      opens: -Math.PI / 2,
    });
  } else
    sides.forEach((leaf, n) => {
      const s = n ? 1 : -1,
        outer = middle + s * half,
        back = d / 2 - FRONT;
      const across = (from: number, to: number): [number, number] =>
        from < to ? [from, to] : [to, from];
      // A back for the leaf, and an edge where it was cut.
      const [a, b] = across(middle + s * 0.004, outer - s * 0.012);
      leaf.box([a, SILL + 0.03, back - 0.018, b, h - SILL - 0.03, back], RIB);
      const [e, f] = across(middle + s * 0.002, middle + s * 0.02);
      leaf.box(
        [e, SILL + 0.018, back - 0.004, f, h - SILL - 0.018, d / 2 - 0.02],
        EDGE,
      );
      leaves.push({
        data: leaf.data(),
        hinge: [outer, 0, d / 2],
        axis: "y",
        opens: s * 1.92,
      });
    });
  return {
    way,
    rest: rest.data(),
    leaves,
    hollow: front
      ? {
          min: [Math.max(-ix, middle - half + 0.09), FLOOR + 0.012, -iz],
          max: [Math.min(ix, middle + half - 0.09), rim - 0.03, d / 2],
        }
      : {
          min: [-ix, FLOOR + 0.012, -d / 2 + LID + 0.02],
          max: [ix, rim, iz],
        },
  };
}

/** The same crate, looked at after `quarters` of a turn: what was its side is its front then. */
export function turnedCrate(shape: CrateShape, quarters: number): CrateShape {
  const q = ((quarters % 4) + 4) % 4;
  if (!q) return shape;
  const c = [1, 0, -1, 0][q]!,
    s = [0, 1, 0, -1][q]!;
  const turn = (list: ArrayLike<number>) => {
    const out = Float32Array.from(list);
    for (let i = 0; i < out.length; i += 3) {
      const x = out[i]!,
        z = out[i + 2]!;
      out[i] = x * c + z * s;
      out[i + 2] = z * c - x * s;
    }
    return out;
  };
  return {
    ...shape,
    positions: turn(shape.positions),
    normals: turn(shape.normals),
  };
}
