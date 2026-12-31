/**
 * (#3345) Finds the panes in a model by its material, when it is exported and never in the game
 * (scripts/model-glass.ts). Every flat patch of `glass` or `glass.screen` is a pane.
 */
import type { GlassFace, ModelPane } from "./model-glass";
import { glassOf, type GlassId } from "./surface-materials";

type P3 = readonly [number, number, number];
type Triangle = readonly [P3, P3, P3];
/** Smaller things are left whole: drinking glasses, bulbs, a window for a finger. A screen that small is still one. */
const LEAST_M = 0.12,
  LEAST_LONG_M = 0.2,
  LEAST_LONG_SCREEN_M = 0.18;
/** Two faces so near to each other are one sheet, seen from both sides; and so deep is the housing of a screen. */
const THICK_M = 0.07,
  HOUSING_M = 0.15,
  PAINT_M = 0.02;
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
  scenes?: { extras?: { pinned?: string[]; slots?: string[] } }[];
  meshes?: {
    primitives: {
      attributes: { POSITION: number; TEXCOORD_0?: number };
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
/** The older models of the station kit have no material on their screens, but a set of paints for just that. */
const SCREEN_PAINT = /^(den:)?screen$/,
  SCREEN_SLOT = "emit_a_low";
/** What is too small or too round for a pane, light, pictures, and a frame without its screen. */
const NO_PANE = /^(lens$|fx:|SR_(decal|tex)_|screen-frame$)/;
/** See-through parts and screens of a model whose material does not say which glass they are. */
export function unnamedGlass({ gltf }: { gltf: Gltf }): string[] {
  const names = (gltf.materials ?? []).flatMap(({ name = "", alphaMode }) =>
    alphaMode === "BLEND" || /display|screen/i.test(name) ? [name] : [],
  );
  return [...new Set(names)].filter((n) => !glassOf(n) && !NO_PANE.test(n));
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
    [0, 1, 2, 3].reduce(
      (n, k) => n + a[k * 4 + (i % 4)]! * b[(i & 12) + k]!,
      0,
    ),
  );

export interface Part {
  node: string;
  glass: GlassId | undefined;
  triangles: readonly Triangle[];
}
/** The triangles of a file in the frame of its models: Z up, metres, the front looks to -y. */
export function partsOf({ gltf, binary }: ReturnType<typeof readGlb>): Part[] {
  const parts: Part[] = [],
    nodes = gltf.nodes ?? [],
    { pinned = [], slots = [] } = gltf.scenes?.[0]?.extras ?? {},
    screenSlot = slots.indexOf(SCREEN_SLOT),
    // The first row is the paint of the place where it stands.
    screenRows = pinned.flatMap((n, i) =>
      SCREEN_PAINT.test(n) ? [i + 1] : [],
    );
  const read = (index: number, width: number) => {
    const {
        bufferView,
        byteOffset = 0,
        componentType,
        count,
      } = gltf.accessors[index]!,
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
        order = [
          ...(p.indices === undefined ? points.keys() : read(p.indices, 1)),
        ],
        triangles = Array.from(
          { length: Math.floor(order.length / 3) },
          (_, i) => order.slice(i * 3, i * 3 + 3),
        ),
        uv =
          p.material === undefined && screenRows.length
            ? read(p.attributes.TEXCOORD_0!, 2)
            : undefined,
        cell = (at: number, cells: number) =>
          Math.floor((uv![at]! / 65535) * cells),
        isScreen = ([at]: number[]) =>
          !!uv &&
          cell(2 * at!, 16) === screenSlot &&
          screenRows.includes(cell(2 * at! + 1, 32)),
        add = (glass: GlassId | undefined, some: number[][]) => {
          if (some.length)
            parts.push({
              ...{ node: node.name ?? "", glass },
              triangles: some.map(
                (t) => t.map((i) => points[i]!) as unknown as Triangle,
              ),
            });
        };
      add(
        glassOf(paintOf(gltf, node, p.material)),
        triangles.filter((t) => !isScreen(t)),
      );
      add("glass.screen", triangles.filter(isScreen));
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
  areaM2: number;
}
/** Triangles that touch and lie in one plane. */
function flats(triangles: readonly Triangle[]): Flat[] {
  let out: Flat[] = [];
  for (const t of triangles) {
    const n = cross(sub(t[1], t[0]), sub(t[2], t[0])),
      long = Math.hypot(...n);
    if (long < 1e-7) continue;
    const normal: P3 = [n[0] / long, n[1] / long, n[2] / long],
      mine: Flat = {
        normal,
        corners: new Map(t.map((p) => [key(p), p])),
        areaM2: long / 2,
      },
      same = out.filter(
        (f) =>
          dot(f.normal, normal) > 0.999 && t.some((p) => f.corners.has(key(p))),
      );
    for (const f of same) {
      for (const [k, p] of f.corners) mine.corners.set(k, p);
      mine.areaM2 += f.areaM2;
    }
    out = [...out.filter((f) => !same.includes(f)), mine];
  }
  return out;
}
interface Face extends Required<GlassFace> {
  normal: P3;
  corners: ReadonlySet<string>;
  areaM2: number;
  way: readonly [number, number];
}
function faceOf({ normal, corners, areaM2 }: Flat): Face {
  const [nx, ny, nz] = normal,
    level = Math.hypot(nx, ny),
    // What lies flat goes on from the pane before it: its width runs along x.
    [x, y] = level > 0.05 ? [nx / level, ny / level] : [0, -1],
    points = [...corners.values()],
    along = points.map((p) => p[1] * x - p[0] * y),
    out = points.map((p) => p[0] * x + p[1] * y),
    up = points.map((p) => p[2]),
    [near, far] = [Math.max(...out), Math.min(...out)],
    // Glass that hangs over to its front has its lower edge at the back.
    [low, back] = nz < -0.02 ? [far, far - near] : [near, near - far],
    at = (s: number) => [mm(x * low - y * s), mm(x * s + y * low)] as const;
  return {
    ...{ normal, areaM2, way: [-y, x], corners: new Set(corners.keys()) },
    ...{ a: at(Math.min(...along)), b: at(Math.max(...along)) },
    ...{ low: mm(Math.min(...up)), high: mm(Math.max(...up)), back: mm(back) },
  };
}
const size = ({ a, b, low, high, back }: Face) =>
  [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(high - low, back)] as const;
/** A point of a face: `u` along it, `v` up it. */
const pointOf = (
  { a, b, low, high, back, way }: Face,
  u: number,
  v: number,
): P3 => [
  a[0] + (b[0] - a[0]) * u - way[1] * back * v,
  a[1] + (b[1] - a[1]) * u + way[0] * back * v,
  low + (high - low) * v,
];
/** Arrows and letters on a sign are painted like a screen, but fill only a part of their width and height. */
const filled = (face: Face) => {
  const [wide, tall] = size(face);
  return face.areaM2 > 0.6 * wide * tall;
};
const tipped = ({ normal }: Face) => Math.round(normal[2] * 3);
const lies = ({ normal }: Face) => Math.abs(normal[2]) > 0.95;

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
/** Does something of the model stand close behind most of this face (`side` 1: before it)? */
function near(
  face: Face,
  all: readonly Triangle[],
  side: 1 | -1,
  from: number,
) {
  const [x, y, z] = face.normal,
    way: P3 = [x * side, y * side, z * side],
    spots = [0.2, 0.5, 0.8].flatMap((u) =>
      [0.2, 0.5, 0.8].map((v) => pointOf(face, u, v)),
    );
  return (
    spots.filter((spot) =>
      all.some((t) => {
        const m = meets(spot, way, t);
        return m !== undefined && m > from && m < CASE_DEEP_M;
      }),
    ).length >
    spots.length / 2
  );
}

/** The faces of one kind of glass, put together to sheets. */
function sheetsOf(
  triangles: readonly Triangle[],
  screen: boolean,
  all: readonly Triangle[],
): Face[][] {
  const sheets: Face[][] = [],
    // A screen has only its front: what is painted like that behind it is its housing.
    thick = screen ? HOUSING_M : THICK_M;
  for (const face of flats(triangles)
    .map(faceOf)
    .filter((f) => size(f).every((m) => m > LEAST_M))
    .filter((f) => !screen || filled(f))
    // What lies flat goes on from what stands, so that comes first.
    .sort((f, g) => +lies(f) - +lies(g))) {
    const at = pointOf(face, 0.5, 0.5),
      twin = sheets.find(
        ([f]) =>
          Math.abs(dot(f!.normal, face.normal)) > 0.95 &&
          Math.hypot(...sub(pointOf(f!, 0.5, 0.5), at)) < thick,
      ),
      [f] = twin ?? [];
    if (twin && f) {
      const [p, q] = [size(f), size(face)];
      if (screen) {
        // People look down on it, or it looks away from its machine. Of two that look the same way the larger one counts.
        const front =
          tipped(face) - tipped(f) ||
          +near(f, all, 1, PAINT_M) - +near(face, all, 1, PAINT_M) ||
          q[0] * q[1] - p[0] * p[1];
        if (front > 0) twin[0] = face;
      } else if (dot(f.normal, face.normal) < 0) {
        // The sheet lies in the middle of both, and looks where its first face looks.
        const half = (p: readonly number[], q: readonly number[]) =>
          [mm((p[0]! + q[0]!) / 2), mm((p[1]! + q[1]!) / 2)] as const;
        twin[0] = { ...f, a: half(f.a, face.b), b: half(f.b, face.a) };
      }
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
  // What lies flat by itself is water, a cell for sunlight, or carries something.
  return sheets.filter((sheet) => !sheet.every(lies));
}

/** The panes of one model. `parts` is all of it: what stands behind the glass counts too. */
export function panesOf(parts: readonly Part[]): ModelPane[] {
  const all = parts.flatMap(({ triangles }) => triangles);
  return (["glass", "glass.screen"] as const).flatMap((kind) => {
    const screen = kind === "glass.screen";
    return sheetsOf(
      parts.flatMap((p) => (p.glass === kind ? p.triangles : [])),
      screen,
      all,
    ).flatMap((sheet): ModelPane[] => {
      const { a, b } = sheet[0]!,
        low = Math.min(...sheet.map((f) => f.low)),
        high = Math.max(...sheet.map((f) => f.high)),
        back = sheet.reduce((n, f) => n + (f.high > f.low ? f.back : 0), 0),
        lean = (Math.atan2(back, high - low) * 180) / Math.PI;
      if (
        Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), high - low) <
        (screen ? LEAST_LONG_SCREEN_M : LEAST_LONG_M)
      )
        return [];
      return [
        {
          use: screen
            ? "screen"
            : sheet.some((f) => near(f, all, -1, THICK_M))
              ? "case"
              : "divider",
          ...{ a, b, low, high },
          ...(Math.abs(back) > 0.01 && { leanDeg: Math.round(lean * 10) / 10 }),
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
