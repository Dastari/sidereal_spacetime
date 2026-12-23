/**
 * Is a model closed from every side? It is looked at from its 6 faces and 8
 * corners, without a graphics card: wherever the inside of a surface is the
 * first thing in sight, the model is open there, and in the game people would
 * see through it or into it.
 */
import { gunzipSync } from "node:zlib";

/** Three corners after each other, nine numbers for each triangle, Z up. */
export type Triangles = readonly number[] | Float64Array;

const D = Math.SQRT1_2;
/** From where it is seen. Models look to -Y, like the pieces of the station kit. */
export const SIDES = {
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 0, 1],
  underside: [0, 0, -1],
  "front left top": [-D, -D, 0.6],
  "front right top": [D, -D, 0.6],
  "back left top": [-D, D, 0.6],
  "back right top": [D, D, 0.6],
  "front left underside": [-D, -D, -0.6],
  "front right underside": [D, -D, -0.6],
  "back left underside": [-D, D, -0.6],
  "back right underside": [D, D, -0.6],
} as const;
export type Side = keyof typeof SIDES;
export const FACES: readonly Side[] = [
  "front",
  "back",
  "left",
  "right",
  "top",
  "underside",
];

export interface Seen {
  /** Share of what is seen from there that is the inside of a surface, 0 to 1. */
  open: Record<Side, number>;
  /** The six faces that are open, the worst first. */
  sides: Side[];
  /** Mean of all 14 looks. */
  mean: number;
  worst: number;
  min: [number, number, number];
  max: [number, number, number];
  triangles: number;
}
/** Below this share it is a joint or a hairline, not a missing side. */
export const OPEN_SHARE = 0.02;

const GRID = 88;
export function seenFromEverySide(t: Triangles): Seen {
  const min: Seen["min"] = [Infinity, Infinity, Infinity],
    max: Seen["max"] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) {
    const v = t[i]!,
      k = i % 3;
    if (v < min[k]!) min[k] = v;
    if (v > max[k]!) max[k] = v;
  }
  const open = {} as Record<Side, number>;
  const front = new Float64Array(GRID * GRID),
    back = new Float64Array(GRID * GRID),
    inside = new Uint8Array(GRID * GRID);
  const n = t.length / 3,
    u = new Float64Array(n),
    v = new Float64Array(n),
    w = new Float64Array(n);
  for (const [side, [x, y, z]] of Object.entries(SIDES) as [
    Side,
    readonly [number, number, number],
  ][]) {
    const l = Math.hypot(x, y, z),
      d = [x / l, y / l, z / l] as const;
    // Right and up of a look along -d.
    const up =
      Math.abs(d[2]) > 0.9 ? ([0, 1, 0] as const) : ([0, 0, 1] as const);
    let r = [
      up[1] * d[2] - up[2] * d[1],
      up[2] * d[0] - up[0] * d[2],
      up[0] * d[1] - up[1] * d[0],
    ];
    const rl = Math.hypot(...r);
    r = r.map((c) => c / rl);
    const h = [
      d[1] * r[2]! - d[2] * r[1]!,
      d[2] * r[0]! - d[0] * r[2]!,
      d[0] * r[1]! - d[1] * r[0]!,
    ];
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const a = t[i * 3]!,
        b = t[i * 3 + 1]!,
        c = t[i * 3 + 2]!;
      u[i] = a * r[0]! + b * r[1]! + c * r[2]!;
      v[i] = a * h[0]! + b * h[1]! + c * h[2]!;
      w[i] = a * d[0] + b * d[1] + c * d[2];
      if (u[i]! < u0) u0 = u[i]!;
      if (u[i]! > u1) u1 = u[i]!;
      if (v[i]! < v0) v0 = v[i]!;
      if (v[i]! > v1) v1 = v[i]!;
    }
    const step = Math.max(u1 - u0, v1 - v0, 1e-6) / (GRID - 4);
    front.fill(-Infinity);
    back.fill(-Infinity);
    for (let i = 0; i < n; i += 3) {
      const ax = (u[i]! - u0) / step + 2,
        ay = (v[i]! - v0) / step + 2,
        bx = (u[i + 1]! - u0) / step + 2,
        by = (v[i + 1]! - v0) / step + 2,
        cx = (u[i + 2]! - u0) / step + 2,
        cy = (v[i + 2]! - v0) / step + 2;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-9) continue;
      const into = area > 0 ? front : back;
      const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)),
        x1 = Math.min(GRID - 1, Math.floor(Math.max(ax, bx, cx) - 0.5)),
        y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)),
        y1 = Math.min(GRID - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
      for (let py = y0; py <= y1; py++)
        for (let px = x0; px <= x1; px++) {
          const qx = px + 0.5,
            qy = py + 0.5;
          const wa = ((bx - qx) * (cy - qy) - (cx - qx) * (by - qy)) / area,
            wb = ((cx - qx) * (ay - qy) - (ax - qx) * (cy - qy)) / area,
            wc = 1 - wa - wb;
          if (wa < -1e-9 || wb < -1e-9 || wc < -1e-9) continue;
          const depth = wa * w[i]! + wb * w[i + 1]! + wc * w[i + 2]!,
            at = py * GRID + px;
          if (depth > into[at]!) into[at] = depth;
        }
    }
    let covered = 0;
    for (let at = 0; at < front.length; at++) {
      if (front[at]! > -Infinity || back[at]! > -Infinity) covered++;
      // Two surfaces in one place are a joint: the outside wins.
      inside[at] = back[at]! > front[at]! + step * 0.35 ? 1 : 0;
    }
    let seen = 0;
    for (let py = 1; py < GRID - 1; py++)
      for (let px = 1; px < GRID - 1; px++) {
        const at = py * GRID + px;
        // A single line of points is the rounding of an edge.
        if (
          inside[at] &&
          inside[at - 1]! + inside[at + 1]! &&
          inside[at - GRID]! + inside[at + GRID]!
        )
          seen++;
      }
    open[side] = covered ? Math.round((seen / covered) * 1000) / 1000 : 0;
  }
  const values = Object.values(open);
  return {
    open,
    sides: FACES.filter((side) => open[side] > OPEN_SHARE).sort(
      (a, b) => open[b] - open[a],
    ),
    mean:
      Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) /
      1000,
    worst: Math.max(...values),
    min,
    max,
    triangles: t.length / 9,
  };
}

type Matrix = number[];
const times = (a: Matrix, b: Matrix): Matrix =>
  Array.from({ length: 16 }, (_, i) => {
    const c = i >> 2,
      r = i & 3;
    return (
      a[r]! * b[c * 4]! +
      a[4 + r]! * b[c * 4 + 1]! +
      a[8 + r]! * b[c * 4 + 2]! +
      a[12 + r]! * b[c * 4 + 3]!
    );
  });
interface Node {
  name?: string;
  mesh?: number;
  skin?: number;
  children?: number[];
  matrix?: Matrix;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
}
const local = (n: Node): Matrix => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1],
    [a, b, c] = n.scale ?? [1, 1, 1],
    [p, q, r] = n.translation ?? [0, 0, 0];
  return [
    (1 - 2 * (y * y + z * z)) * a,
    2 * (x * y + z * w) * a,
    2 * (x * z - y * w) * a,
    0,
    2 * (x * y - z * w) * b,
    (1 - 2 * (x * x + z * z)) * b,
    2 * (y * z + x * w) * b,
    0,
    2 * (x * z + y * w) * c,
    2 * (y * z - x * w) * c,
    (1 - 2 * (x * x + y * y)) * c,
    0,
    p,
    q,
    r,
    1,
  ];
};
export interface GlbModel {
  triangles: number[];
  /** Named empty nodes: ports and mounts, Z up. */
  points: Map<string, [number, number, number]>;
}
/** Reads a GLB, or a packed one, into the frame of the station: Z up, looking to -Y.
 * Glass is left out: the inside behind it is meant to be seen. Surfaces that the
 * game draws from both sides, such as leaves, come back turned both ways when
 * `bothSides` is set.
 * `wanted` leaves out nodes by name. */
export function readGlb(
  file: Uint8Array,
  wanted: (node: string) => boolean = () => true,
  bothSides = false,
): GlbModel {
  const bytes = Buffer.from(file[0] === 0x1f ? gunzipSync(file) : file),
    length = bytes.readUInt32LE(12),
    doc = JSON.parse(bytes.subarray(20, 20 + length).toString("utf8")),
    data = bytes.subarray(28 + length);
  const READ: Record<number, [number, (at: number) => number, number]> = {
    5120: [1, (at) => data.readInt8(at), 127],
    5121: [1, (at) => data.readUInt8(at), 255],
    5122: [2, (at) => data.readInt16LE(at), 32767],
    5123: [2, (at) => data.readUInt16LE(at), 65535],
    5125: [4, (at) => data.readUInt32LE(at), 1],
    5126: [4, (at) => data.readFloatLE(at), 1],
  };
  const numbers = (index: number, width: number) => {
    const a = doc.accessors[index],
      view = doc.bufferViews[a.bufferView],
      [size, read, full] = READ[a.componentType]!,
      stride = view.byteStride ?? size * width,
      start = (view.byteOffset ?? 0) + (a.byteOffset ?? 0),
      out: number[] = [];
    for (let i = 0; i < a.count; i++)
      for (let k = 0; k < width; k++)
        out.push(
          read(start + i * stride + k * size) / (a.normalized ? full : 1),
        );
    return out;
  };
  const model: GlbModel = { triangles: [], points: new Map() };
  const visit = (index: number, parent: Matrix) => {
    const node = doc.nodes[index] as Node,
      m = times(parent, local(node));
    if (node.mesh === undefined) {
      if (node.name) model.points.set(node.name, [m[12]!, -m[14]!, m[13]!]);
    } else if (wanted(node.name ?? ""))
      for (const p of doc.meshes[node.mesh].primitives) {
        if (doc.materials?.[p.material]?.alphaMode === "BLEND") continue;
        const both = bothSides && doc.materials?.[p.material]?.doubleSided;
        const at = numbers(p.attributes.POSITION, 3),
          order =
            p.indices === undefined
              ? at.map((_, i) => i).slice(0, at.length / 3)
              : numbers(p.indices, 1);
        // A skinned mesh ignores its own place. A mirrored one turns inside out.
        const s =
            node.skin === undefined
              ? m
              : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
          mirrored =
            s[0]! * (s[5]! * s[10]! - s[6]! * s[9]!) -
              s[4]! * (s[1]! * s[10]! - s[2]! * s[9]!) +
              s[8]! * (s[1]! * s[6]! - s[2]! * s[5]!) <
            0;
        for (let i = 0; i + 2 < order.length; i += 3)
          for (const k of [
            ...(mirrored ? [0, 2, 1] : [0, 1, 2]),
            ...(both ? (mirrored ? [0, 1, 2] : [0, 2, 1]) : []),
          ]) {
            const v = order[i + k]! * 3,
              [x, y, z] = [at[v]!, at[v + 1]!, at[v + 2]!];
            model.triangles.push(
              s[0]! * x + s[4]! * y + s[8]! * z + s[12]!,
              -(s[2]! * x + s[6]! * y + s[10]! * z + s[14]!),
              s[1]! * x + s[5]! * y + s[9]! * z + s[13]!,
            );
          }
      }
    for (const child of node.children ?? []) visit(child, m);
  };
  const child = new Set((doc.nodes as Node[]).flatMap((n) => n.children ?? []));
  const roots: number[] =
    doc.scenes?.[doc.scene ?? 0]?.nodes ??
    doc.nodes
      .map((_: Node, i: number) => i)
      .filter((i: number) => !child.has(i));
  for (const root of roots)
    visit(root, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  return model;
}
