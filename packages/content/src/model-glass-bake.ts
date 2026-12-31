/**
 * (#3345) Finds the panes in a model by its material, when it is exported and never in the game
 * (scripts/model-glass.ts). Every flat patch of `glass` or `glass.screen` is a pane.
 */
import type { GlassFace, ModelPane } from "./model-glass";
import { glassOf, type GlassId } from "./surface-materials";

type P3 = readonly [number, number, number];
type Triangle = readonly [P3, P3, P3];
/** Smaller things are left whole: drinking glasses, bulbs, a window for a finger. */
const LEAST_M = 0.09,
  LEAST_LONG_M = 0.2;
/** Two faces so near to each other are one sheet, seen from both sides. */
const THICK_M = 0.07;
/** Behind the front of a case or a cabinet something stands within an arm's length. Where a person has room, the glass
 * is a partition: seen from both sides, and as strong as one. */
const CASE_DEEP_M = 0.65;

const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross = (a: P3, b: P3): P3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  mm = (v: number) => Math.round(v * 1000) / 1000 + 0,
  key = (p: P3) => p.map((v) => Math.round(v * 1000)).join();

interface Node {
  name?: string;
  mesh?: number;
  children?: number[];
  matrix?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}
interface Gltf {
  nodes?: Node[];
  scenes?: { nodes?: number[] }[];
  meshes?: {
    primitives: {
      attributes: { POSITION: number };
      indices?: number;
      material?: number;
    }[];
  }[];
  materials?: { name?: string; alphaMode?: string }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
  }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}
export function readGlb(glb: Uint8Array): { gltf: Gltf; binary: DataView } {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength),
    length = view.getUint32(12, true);
  return {
    gltf: JSON.parse(
      new TextDecoder().decode(glb.subarray(20, 20 + length)),
    ) as Gltf,
    binary: new DataView(glb.buffer, glb.byteOffset + 28 + length),
  };
}
/** What a part of a model is made of: the name of its material. The files of the station kit have none, and put
 * whatever is painted as glass into a layer of its own. */
const paintOf = (gltf: Gltf, node: Node, material?: number) =>
  material === undefined
    ? /\.clear$/.test(node.name ?? "")
      ? "glass"
      : ""
    : (gltf.materials?.[material]?.name ?? "");
/** See-through parts of a model whose material does not say which glass they are. */
export function unnamedGlass({ gltf }: { gltf: Gltf }): string[] {
  const found = new Set<string>();
  for (const { name = "", alphaMode } of gltf.materials ?? [])
    if (alphaMode === "BLEND" && !glassOf(name)) found.add(name);
  return [...found];
}

function matrixOf({ matrix, translation, rotation, scale }: Node): number[] {
  if (matrix) return matrix;
  const [x, y, z, w] = rotation ?? [0, 0, 0, 1],
    [sx, sy, sz] = scale ?? [1, 1, 1],
    [tx, ty, tz] = translation ?? [0, 0, 0];
  return [
    ...[(1 - 2 * (y! * y! + z! * z!)) * sx!, 2 * (x! * y! + z! * w!) * sx!],
    ...[2 * (x! * z! - y! * w!) * sx!, 0],
    ...[2 * (x! * y! - z! * w!) * sy!, (1 - 2 * (x! * x! + z! * z!)) * sy!],
    ...[2 * (y! * z! + x! * w!) * sy!, 0],
    ...[2 * (x! * z! + y! * w!) * sz!, 2 * (y! * z! - x! * w!) * sz!],
    ...[(1 - 2 * (x! * x! + y! * y!)) * sz!, 0, tx!, ty!, tz!, 1],
  ];
}
const times = (a: number[], b: number[]) =>
  Array.from({ length: 16 }, (_, i) =>
    [0, 1, 2, 3].reduce((n, k) => n + a[k * 4 + (i % 4)]! * b[(i & 12) + k]!, 0),
  );

interface Part {
  node: string;
  glass: GlassId | undefined;
  triangles: Triangle[];
}
/** The triangles of a file in the frame of its models: Z up, metres, the front looks to -y. */
export function partsOf({
  gltf,
  binary,
}: ReturnType<typeof readGlb>): Part[] {
  const parts: Part[] = [],
    nodes = gltf.nodes ?? [];
  const read = (index: number, width: number) => {
    const { bufferView, byteOffset = 0, componentType, count } =
        gltf.accessors[index]!,
      view = gltf.bufferViews[bufferView]!,
      size = componentType === 5123 ? 2 : componentType === 5121 ? 1 : 4,
      step = view.byteStride ?? size * width,
      start = (view.byteOffset ?? 0) + byteOffset;
    return Array.from({ length: count * width }, (_, i) => {
      const at = start + Math.floor(i / width) * step + (i % width) * size;
      return componentType === 5126
        ? binary.getFloat32(at, true)
        : componentType === 5125
          ? binary.getUint32(at, true)
          : componentType === 5123
            ? binary.getUint16(at, true)
            : binary.getUint8(at);
    });
  };
  const walk = (index: number, parent?: number[]) => {
    const node = nodes[index]!,
      own = matrixOf(node),
      m = parent ? times(parent, own) : own;
    for (const p of gltf.meshes?.[node.mesh ?? -1]?.primitives ?? []) {
      const flat = read(p.attributes.POSITION, 3),
        points = Array.from({ length: flat.length / 3 }, (_, i): P3 => {
          const [x, y, z] = flat.slice(i * 3, i * 3 + 3) as [
              number,
              number,
              number,
            ],
            at = (k: number) =>
              m[k]! * x + m[4 + k]! * y + m[8 + k]! * z + m[12 + k]!;
          return [at(0), -at(2), at(1)];
        }),
        order = p.indices === undefined ? points.keys() : read(p.indices, 1),
        corners = [...order].map((i) => points[i]!);
      parts.push({
        node: node.name ?? "",
        glass: glassOf(paintOf(gltf, node, p.material)),
        triangles: Array.from(
          { length: Math.floor(corners.length / 3) },
          (_, i) => corners.slice(i * 3, i * 3 + 3) as unknown as Triangle,
        ),
      });
    }
    for (const child of node.children ?? []) walk(child, m);
  };
  const inner = new Set(nodes.flatMap(({ children = [] }) => children));
  nodes.forEach((_, i) => inner.has(i) || walk(i));
  return parts;
}

interface Flat {
  normal: P3;
  corners: Map<string, P3>;
}
/** Triangles that touch and lie in one plane. */
function flats(triangles: readonly Triangle[]): Flat[] {
  let out: Flat[] = [];
  for (const t of triangles) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0])),
      long = Math.hypot(...n);
    if (long < 1e-7) continue;
    const normal: P3 = [n[0] / long, n[1] / long, n[2] / long],
      mine: Flat = { normal, corners: new Map(t.map((p) => [key(p), p])) },
      same = out.filter(
        (f) =>
          dot(f.normal, normal) > 0.999 && t.some((p) => f.corners.has(key(p))),
      );
    for (const f of same) for (const [k, p] of f.corners) mine.corners.set(k, p);
    out = [...out.filter((f) => !same.includes(f)), mine];
  }
  return out;
}
interface Face extends Required<GlassFace> {
  normal: P3;
  corners: ReadonlySet<string>;
  way: readonly [number, number];
}
function faceOf({ normal, corners }: Flat): Face {
  const [nx, ny] = normal,
    level = Math.hypot(nx, ny),
    // What lies flat goes on from the pane before it: its width runs along x.
    [x, y] = level > 0.05 ? [nx / level, ny / level] : [0, -1],
    points = [...corners.values()],
    along = points.map((p) => p[1] * x - p[0] * y),
    out = points.map((p) => p[0] * x + p[1] * y),
    high = points.map((p) => p[2]),
    front = Math.max(...out),
    at = (s: number) => [mm(x * front - y * s), mm(x * s + y * front)] as const;
  return {
    ...{ normal, way: [-y, x], corners: new Set(corners.keys()) },
    ...{ a: at(Math.min(...along)), b: at(Math.max(...along)) },
    ...{ low: mm(Math.min(...high)), high: mm(Math.max(...high)) },
    back: mm(front - Math.min(...out)),
  };
}
const size = ({ a, b, low, high, back }: Face) =>
  [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(high - low, back)] as const;
const middle = ({ a, b, low, high }: Face): P3 => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  (low + high) / 2,
];

/** Way from a point along a ray to a triangle, metres. */
function meets(from: P3, way: P3, [a, b, c]: Triangle): number | undefined {
  const u = sub(b, a),
    v = sub(c, a),
    p = cross(way, v),
    d = dot(u, p);
  if (Math.abs(d) < 1e-9) return;
  const s = sub(from, a),
    along = dot(s, p) / d,
    q = cross(s, u),
    up = dot(way, q) / d;
  return along < 0 || up < 0 || along + up > 1 ? undefined : dot(v, q) / d;
}
/** Does something of the model stand close behind this face? */
function backed(face: Face, triangles: readonly Triangle[]) {
  const { a, b, low, high, back, normal } = face,
    [x, y] = [face.way[1], -face.way[0]];
  for (const u of [0.2, 0.5, 0.8])
    for (const v of [0.2, 0.5, 0.8]) {
      const from: P3 = [
          a[0] + (b[0] - a[0]) * u - x * back * v,
          a[1] + (b[1] - a[1]) * u - y * back * v,
          low + (high - low) * v,
        ],
        way: P3 = [-normal[0], -normal[1], -normal[2]];
      for (const t of triangles) {
        const m = meets(from, way, t);
        if (m !== undefined && m > THICK_M && m < CASE_DEEP_M) return true;
      }
    }
  return false;
}

/** The panes of one model. `parts` is all of it: what stands behind the glass counts too. */
export function panesOf(parts: readonly Part[]): ModelPane[] {
  const all = parts.flatMap(({ triangles }) => triangles);
  return (["glass", "glass.screen"] as const).flatMap((kind) => {
    const screen = kind === "glass.screen",
      faces = flats(
        parts.flatMap(({ glass, triangles }) => (glass === kind ? triangles : [])),
      )
        .map(faceOf)
        .filter((f) => size(f).every((m) => m > LEAST_M))
        // The back of a screen is its housing.
        .filter((f) => !screen || !backed({ ...f, normal: [-f.normal[0], -f.normal[1], -f.normal[2]] }, all) || true);
    const sheets: Face[][] = [];
    for (const face of faces) {
      const twin = sheets.find(([f]) => {
        const [p, q] = [middle(f!), middle(face)];
        return (
          sheets.length &&
          dot(f!.normal, face.normal) < -0.99 &&
          Math.hypot(...sub(p, q)) < THICK_M
        );
      });
      if (twin) {
        // The sheet lies in the middle of both, and looks where its first face looks.
        const [f] = twin,
          half = (p: readonly number[], q: readonly number[]) =>
            [mm((p[0]! + q[0]!) / 2), mm((p[1]! + q[1]!) / 2)] as const;
        twin[0] = { ...f!, a: half(f!.a, face.b), b: half(f!.b, face.a) };
        continue;
      }
      // Bent over its width it is one sheet. A corner in the plan has a post, and is the end of one.
      const bent = sheets.find((sheet) =>
        sheet.some(
          (f) =>
            f.way[0] * face.way[0] + f.way[1] * face.way[1] > 0.99 &&
            [...face.corners].filter((c) => f.corners.has(c)).length > 1,
        ),
      );
      if (bent) bent.push(face);
      else sheets.push([face]);
    }
    return sheets.flatMap((sheet): ModelPane[] => {
      const first = sheet[0]!,
        low = Math.min(...sheet.map((f) => f.low)),
        high = Math.max(...sheet.map((f) => f.high)),
        back = sheet.reduce((n, f) => n + (f.high > f.low ? f.back : 0), 0);
      if (Math.max(size(first)[0], high - low) < LEAST_LONG_M) return [];
      // What lies flat by itself is water, or carries something.
      if (!screen && sheet.every((f) => Math.abs(f.normal[2]) > 0.95)) return [];
      const lean = (Math.atan2(back, high - low) * 180) / Math.PI;
      return [
        {
          use: screen
            ? "screen"
            : sheet.some((f) => backed(f, all))
              ? "case"
              : "divider",
          ...{ a: first.a, b: first.b, low, high },
          ...(back > 0.01 && { leanDeg: Math.round(lean * 10) / 10 }),
          ...(sheet.length > 1 && {
            faces: sheet.map(({ a, b, low, high, back }) => ({
              ...{ a, b, low, high, back },
            })),
          }),
        },
      ];
    });
  });
}
