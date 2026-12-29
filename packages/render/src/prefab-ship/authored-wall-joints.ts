/**
 * The low walls of the authored Wayfarer, fitted between the things they meet (#3014).
 *
 * Its walls are models that each run from grid point to grid point, so two of them that meet
 * lie in each other up to half of their depth, and nothing stands in the corner. Here the
 * shared rules (`@sidereal/sim/wall-joints`) say where each one stops and where a post
 * stands. A wall is a set of plain and bevelled boxes: every box is moved or made shorter
 * with its bevels as they are, and a post is made of boxes of the same wall. So no model,
 * material or draw is added, and nothing but the picture changes.
 */
import {
  wallJoints,
  type JointOutline,
  type JointPoint,
  type JointPost,
  type JointRun,
} from "@sidereal/sim/wall-joints";

interface Row {
  object: string;
  piece: string;
  /** Rows of a placement in the metres of the prefab. */
  matrix: readonly (readonly number[])[];
}
interface Geometry {
  positions: number[];
  normals: number[];
  indices: number[];
  uvs?: number[] | undefined;
}
/** Lower corner, then upper corner, in the frame of a wall: along, up, to its right. */
type Box = readonly [number, number, number, number, number, number];
interface Part {
  box: Box;
  /** Vertices, and triangles that count in them. */
  vertices: readonly number[];
  triangles: readonly number[];
}
/** A frame on the floor: where `along` starts, and where it points. */
interface Frame {
  at: JointPoint;
  way: JointPoint;
  /** A placement can make a wall a little shorter, so that a door has room. */
  scale: number;
}

/** Half of the depth of a low wall at its widest, and so much a post stands out from it. */
const HALF = 0.139,
  PROUD = 0.006,
  TOP = 1.129,
  /** A post at a door, a little less than its body so that no gap is left. */
  DOOR_POST = [0.112, 0.25] as const,
  /** Half of the frame between two panels, and the one at each end of a wall. */
  DIVIDER = 0.035,
  EDGE = 0.04,
  /** What is farther than this from both ends of a panel belongs to its middle. */
  MIDDLE = 0.3,
  /** The door of a locker needs a panel as wide as this. */
  LOCKER = 0.86;
const WALL = /^int\.halfwall\.l([\d.]+)$/,
  POST = /^int\.post\./;
/** Height, and half of the depth, of the plain box inside every wall. */
const CORE = [1.0552, 0.1052] as const;
/** The hull and the bulkhead: here a wall ends, and here it always did. */
const HULL: readonly JointOutline[] = [
  rect(-11.5, -6.5, 4.5, -5.5),
  rect(-11.5, 5.5, 4.5, 6.5),
  rect(-11.5, -6.5, -10.75, 6.5),
  rect(4.5, -6.5, 5, 6.5),
];
/** The model with the wide doors through the hull brings four of the walls along, cut to
 * make room for the frames of those doors. They are drawn from the walls beside them. */
export const DOOR_DECK = "native.deck";
const DECK_WALLS: readonly (readonly [string, JointPoint, JointPoint])[] = [
    ["PART_near_0", [-10.75, 1.5], [-9, 1.5]],
    ["PART_near_1", [-7, 1.5], [-5.25, 1.5]],
    ["PART_near_3", [0.45, 1.5], [3, 1.5]],
    ["PART_near_3:b", [4, 1.5], [4.5, 1.5]],
    ["PART_x-6.25_near_0", [-6.25, 1.5], [-6.25, 5]],
  ],
  DECK_DOORS: readonly JointOutline[] = [
    rect(-9, 1.25, -7, 1.75),
    rect(3, 1.25, 4, 1.75),
    // The frame of the cargo door in the hull.
    rect(-9, 5, -5, 6.5),
  ];

function rect(x0: number, y0: number, x1: number, y1: number): JointOutline {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}
/** The boxes a mesh is made of: triangles that share a place belong together. */
function partsOf({ positions, indices }: Geometry): Part[] {
  const ids = new Map<string, number>(),
    root: number[] = [],
    find = (i: number): number =>
      root[i] === i ? i : (root[i] = find(root[i]!)),
    place = Array.from({ length: positions.length / 3 }, (_, i) => {
      const key = [0, 1, 2]
        .map((k) => Math.round(positions[i * 3 + k]! * 1e4))
        .join();
      let id = ids.get(key);
      if (id === undefined) {
        ids.set(key, (id = root.length));
        root.push(id);
      }
      return id;
    });
  for (let i = 0; i < indices.length; i += 3)
    for (const k of [1, 2])
      root[find(place[indices[i + k]!]!)] = find(place[indices[i]!]!);
  const parts = new Map<
    number,
    { box: number[]; at: Map<number, number>; triangles: number[] }
  >();
  for (const index of indices) {
    const key = find(place[index]!);
    let part = parts.get(key);
    if (!part)
      parts.set(
        key,
        (part = {
          box: [...Array(3).fill(Infinity), ...Array(3).fill(-Infinity)],
          at: new Map(),
          triangles: [],
        }),
      );
    let vertex = part.at.get(index);
    if (vertex === undefined) {
      part.at.set(index, (vertex = part.at.size));
      for (let k = 0; k < 3; k++) {
        const v = positions[index * 3 + k]!;
        part.box[k] = Math.min(part.box[k]!, v);
        part.box[k + 3] = Math.max(part.box[k + 3]!, v);
      }
    }
    part.triangles.push(vertex);
  }
  return [...parts.values()].map(({ box, at, triangles }) => ({
    box: box as unknown as Box,
    vertices: [...at.keys()],
    triangles,
  }));
}
const frameOf = ({ matrix }: Row): Frame => ({
  at: [matrix[0]![3]!, matrix[1]![3]!],
  way: [Math.round(matrix[0]![0]!), Math.round(matrix[1]![0]!)],
  scale: Math.hypot(matrix[0]![0]!, matrix[1]![0]!),
});
const onward = ({ at, way }: Omit<Frame, "scale">, by: number): JointPoint => [
  at[0] + way[0] * by,
  at[1] + way[1] * by,
];

/** Copies boxes of `source`, resized, from one frame on the floor into another. */
class Fitter {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly indices: number[] = [];
  readonly uvs: number[] | undefined;
  constructor(
    readonly source: Geometry,
    readonly into: Frame,
  ) {
    this.uvs = source.uvs && [];
  }
  /** Each corner of the box keeps its bevel. An end that nobody sees is left out, and so is
   * all that lies inside the core of a wall, such as the backs of its panels. */
  add(
    { box, vertices, triangles }: Part,
    to: Box,
    from: Frame,
    hidden: readonly [boolean, boolean] = [false, false],
    core = false,
  ) {
    const { source, into } = this,
      placed = vertices.map((index) =>
        [0, 1, 2].map((k) => {
          const v = source.positions[index * 3 + k]!,
            [low, high] = [box[k]!, box[k + 3]!];
          return v - low < high - v ? v - low + to[k]! : v - high + to[k + 3]!;
        }),
      ) as [number, number, number][],
      out = new Map<number, number>(),
      /** A direction, from the frame of the box into that of the wall it goes to. */
      turned = (x: number, right: number): [number, number] => {
        const px = from.way[0] * x + from.way[1] * right,
          py = from.way[1] * x - from.way[0] * right;
        return [
          into.way[0] * px + into.way[1] * py,
          into.way[1] * px - into.way[0] * py,
        ];
      },
      [ox, oy] = [from.at[0] - into.at[0], from.at[1] - into.at[1]],
      [sx, sz] = [
        into.way[0] * ox + into.way[1] * oy,
        into.way[1] * ox - into.way[0] * oy,
      ],
      vertex = (v: number) => {
        let at = out.get(v);
        if (at !== undefined) return at;
        out.set(v, (at = this.positions.length / 3));
        const [x, up, right] = placed[v]!,
          index = vertices[v]!,
          [lx, lz] = turned(x, right),
          [nx, nz] = turned(
            source.normals[index * 3]!,
            source.normals[index * 3 + 2]!,
          );
        this.positions.push((lx + sx) / into.scale, up, lz + sz);
        this.normals.push(nx, source.normals[index * 3 + 1]!, nz);
        this.uvs?.push(source.uvs![index * 2]!, source.uvs![index * 2 + 1]!);
        return at;
      };
    for (let i = 0; i < triangles.length; i += 3) {
      const corners = triangles.slice(i, i + 3),
        all = (is: (p: readonly [number, number, number]) => boolean) =>
          corners.every((v) => is(placed[v]!));
      if (
        (hidden[0] && all(([x]) => Math.abs(x - to[0]) < 1e-5)) ||
        (hidden[1] && all(([x]) => Math.abs(x - to[3]) < 1e-5)) ||
        (core &&
          all(([, up, right]) => up < CORE[0] && Math.abs(right) < CORE[1]))
      )
        continue;
      for (const v of corners) this.indices.push(vertex(v));
    }
  }
}
/** From where to where each panel of a wall of this length runs. */
function baysOf(length: number): [number, number][] {
  // As the walls were modelled: no panel is wider than two metres.
  const n = Math.max(1, Math.ceil(length / 2 - 1e-6));
  return Array.from({ length: n }, (_, i) => [
    (i * length) / n,
    ((i + 1) * length) / n,
  ]);
}

export interface AuthoredWallJoints {
  /** The surface of one material of a wall as it stands between its neighbours. */
  fit<G extends Geometry>(
    row: Row,
    geometry: G,
    material: string,
    transform: ArrayLike<number>,
  ): G;
  readonly posts: ReadonlyMap<string, JointPost>;
  readonly runs: readonly JointRun[];
}

export function authoredWallJoints(rows: readonly Row[]): AuthoredWallJoints {
  const walls = rows.flatMap((row) => {
      const length = Number(WALL.exec(row.piece)?.[1]);
      const frame = frameOf(row);
      return length ? [{ row, length, frame }] : [];
    }),
    byName = new Map(walls.map((wall) => [wall.row.object, wall])),
    /** Draws what no wall of its own can: it has all the paints and one plain panel. */
    host = walls.find(({ length }) => length === 1.5) ?? walls[0],
    deck = rows.some(({ piece }) => piece === DOOR_DECK),
    posts = rows.flatMap((row) => {
      if (!POST.test(row.piece)) return [];
      const { at, way } = frameOf(row),
        [u, v] = way[0] ? DOOR_POST : [DOOR_POST[1], DOOR_POST[0]];
      return [
        {
          at,
          outline: rect(at[0] - u, at[1] - v, at[0] + u, at[1] + v),
        },
      ];
    }),
    lines = [
      ...walls.map(
        ({ row, length, frame }) =>
          [row.object, frame.at, onward(frame, length * frame.scale)] as const,
      ),
      ...(deck ? DECK_WALLS : []),
    ],
    joints = wallJoints(
      lines.flatMap(([id, a, b]) => {
        // A door can stand in the middle of a wall that is one model.
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]),
          way = [(b[0] - a[0]) / long, (b[1] - a[1]) / long] as const,
          stops = posts
            .map(({ at: [x, y] }) => ({
              s: (x - a[0]) * way[0] + (y - a[1]) * way[1],
              off: Math.abs((y - a[1]) * way[0] - (x - a[0]) * way[1]),
            }))
            .filter(({ s, off }) => off < 1e-6 && s > 1e-6 && s < long - 1e-6)
            .map(({ s }) => s)
            .sort((p, q) => p - q),
          cuts = [0, ...stops, long];
        return cuts.slice(1).map((s, i) => ({
          id: `${id}|${i}`,
          a: onward({ at: a, way }, cuts[i]!),
          b: onward({ at: a, way }, s),
          look: "low",
          half: HALF,
          top: TOP,
        }));
      }),
      [
        ...posts.map(({ outline }) => outline),
        ...HULL,
        ...(deck ? DECK_DOORS : []),
      ],
      { proud: PROUD, reach: 0.3 },
    ),
    ownerOf = (id: string) => byName.get(id.split("|")[0]!) ?? host!,
    split = new WeakMap<Geometry, Part[]>(),
    partsIn = (geometry: Geometry) => {
      let parts = split.get(geometry);
      if (!parts) split.set(geometry, (parts = partsOf(geometry)));
      return parts;
    };

  function run(out: Fitter, r: JointRun, parts: readonly Part[]) {
    const name = r.walls[0]!.split("|")[0]!,
      wall = ownerOf(r.walls[0]!),
      own = byName.has(name),
      long = Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]),
      way = [(r.b[0] - r.a[0]) / long, (r.b[1] - r.a[1]) / long] as const,
      length = long - r.start - r.end;
    // Between a post and the frame of a door beside it nothing is left.
    if (length < 0.05) return;
    const from: Frame = {
        at: onward({ at: r.a, way }, r.start),
        way,
        scale: 1,
      },
      // Panels stay what they were, as far as this part of the wall has them.
      scale = own ? wall.frame.scale : 1,
      begins = own
        ? ((r.a[0] - wall.frame.at[0]) * way[0] +
            (r.a[1] - wall.frame.at[1]) * way[1]) /
          scale
        : 0,
      drawn = baysOf(wall.length),
      count = own
        ? Math.max(
            1,
            drawn.filter(
              ([p, q]) =>
                (p + q) / 2 > begins && (p + q) / 2 < begins + long / scale,
            ).length,
          )
        : baysOf(length).length,
      first = own
        ? Math.max(
            0,
            Math.min(
              drawn.length - count,
              drawn.findIndex(([, q]) => q > begins + 1e-6),
            ),
          )
        : 0,
      bay = length / count,
      hidden = r.closed;
    for (const part of parts) {
      const [x0, y0, z0, x1, y1, z1] = part.box,
        put = (a: number, b: number, ends?: readonly [boolean, boolean]) =>
          out.add(
            part,
            [a, y0, z0, b, y1, z1],
            from,
            ends,
            z1 - z0 < CORE[1] * 2 - 0.001 || z1 - z0 > CORE[1] * 2 + 0.001,
          );
      // Along the whole wall: the core, the cap, the base, the line of light.
      if (isLong(part)) {
        // The line of light stops short of an end that is seen, and joins the one of a post.
        const [a, b] = r.closed.map((closed) =>
          closed ? 0 : Math.max(0, x0),
        ) as [number, number];
        if (length > a + b + 0.05) put(a, length - b, hidden);
        continue;
      }
      const middle = (x0 + x1) / 2;
      // The frame at each end, and those between two panels.
      if (y1 - y0 > 1 && x1 - x0 < 0.1) {
        if (middle < EDGE) put(0, EDGE, [hidden[0], false]);
        else if (middle > wall.length - EDGE)
          put(length - EDGE, length, [false, hidden[1]]);
        else {
          const nth = drawn.findIndex(([, q]) => Math.abs(q - middle) < 0.01),
            k = nth - first + 1;
          if (k > 0 && k < count) put(k * bay - DIVIDER, k * bay + DIVIDER);
        }
        continue;
      }
      drawn.forEach(([p, q], nth) => {
        if (middle < p || middle > q) return;
        for (let k = 0; k < count; k++) {
          if ((first + k) % drawn.length !== nth) continue;
          const [a, b] = [k * bay, (k + 1) * bay],
            wide = x1 - x0;
          // A panel keeps its distance from both frames; a small thing keeps its size.
          if (wide > (q - p) / 2) {
            if (bay - (x0 - p) - (q - x1) > 0.04)
              put(a + (x0 - p), b - (q - x1));
          } else if (Math.min(x0 - p, q - x1) > MIDDLE) {
            // The door of a locker, with its frame and its handle: all of it moves as one.
            const by = (a + b - p - q) / 2;
            if (bay > LOCKER) put(x0 + by, x1 + by);
          } else if (wide < bay - 0.16) {
            const side = q - x1 < x0 - p,
              at = side ? b - (q - x1) - wide : a + (x0 - p);
            put(at, at + wide);
          }
        }
      });
    }
  }
  /** Base, body, a dark line, and a cap that lies a little over those of the walls. */
  function post(
    out: Fitter,
    { outline }: JointPost,
    parts: readonly Part[],
    material: string,
  ) {
    const xs = outline.map(([x]) => x),
      ys = outline.map(([, y]) => y),
      [x0, x1] = [Math.min(...xs), Math.max(...xs)],
      [y0, y1] = [Math.min(...ys), Math.max(...ys)],
      from: Frame = { at: [0, 0], way: [1, 0], scale: 1 },
      // The strip on top is the softest box, the base the plainest.
      part = parts.find(isLong),
      box = (by: number, low: number, high: number) => {
        if (part)
          out.add(
            part,
            [x0 - by, low, -y1 - by, x1 + by, high, -y0 + by],
            from,
          );
      };
    if (material === "secondary") {
      box(0, 0.02, 1.06);
      box(0.005, 0.135, 0.17);
      box(0.004, 1.072, 1.15);
    } else if (material === "dark") {
      box(0.004, 0, 0.15);
      box(-0.006, 1.05, 1.08);
    } else if (material === "emit_b@low") box(0.007, 0.03, 0.05);
    else if (material === "trim") box(-0.012, 1.14, 1.17);
  }

  return {
    posts: joints.posts,
    runs: joints.runs,
    fit(row, geometry, name, transform) {
      const material = name.replace(/\.\d{3,}$/, "");
      if (row.piece === DOOR_DECK)
        return withoutWalls(geometry, material, transform);
      const wall = byName.get(row.object);
      if (!wall) return geometry;
      const parts = partsIn(geometry),
        out = new Fitter(geometry, wall.frame);
      for (const r of joints.runs)
        if (ownerOf(r.walls[0]!) === wall) run(out, r, parts);
      for (const p of joints.posts.values())
        if (ownerOf(p.walls[0]!) === wall) post(out, p, parts, material);
      return {
        ...geometry,
        positions: out.positions,
        normals: out.normals,
        indices: out.indices,
        ...(out.uvs && { uvs: out.uvs }),
      };
    },
  };
}
/** Does a box run along the whole wall, not only from frame to frame? */
const isLong = ({ box: [x0, , z0, x1, y1, z1] }: Part) =>
  // On both sides of the wall at once, or the thin line of light near the floor.
  x1 - x0 > 0.2 && (z0 * z1 < 0 || y1 < 0.06);

/** The model of the wide doors without the walls that came with it. */
function withoutWalls<G extends Geometry>(
  geometry: G,
  material: string,
  /** From the model to the renderer, whose X is -y and whose Z is -x of the prefab. */
  transform: ArrayLike<number>,
): G {
  if (!/^(secondary|dark|primary|trim|emit_b(@low)?)$/.test(material))
    return geometry;
  const { positions, normals, indices, uvs } = geometry,
    m = transform,
    wide = HALF + 0.004,
    bands = DECK_WALLS.map(([, [ax, ay], [bx, by]]) =>
      ax === bx
        ? [ax - wide, ay - wide, bx + wide, by + 0.006]
        : [ax - 0.006, ay - wide, bx + 0.006, by + wide],
    ),
    // For each place the walls it lies in, as bits; none if it is not above the floor.
    within = Array.from({ length: positions.length / 3 }, (_, i) => {
      const [px, py, pz] = [0, 1, 2].map((k) => positions[i * 3 + k]!) as [
          number,
          number,
          number,
        ],
        [wx, wy, wz] = [0, 1, 2].map(
          (k) => px * m[k]! + py * m[4 + k]! + pz * m[8 + k]! + m[12 + k]!,
        ) as [number, number, number],
        [x, y] = [-wz, -wx];
      if (wy < -0.003 || wy > TOP + 0.003) return 0;
      return bands.reduce(
        (bits, [x0, y0, x1, y1], k) =>
          x > x0! && x < x1! && y > y0! && y < y1! ? bits | (1 << k) : bits,
        0,
      );
    }),
    kept = new Map<number, number>(),
    out: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]!, indices[i + 1]!, indices[i + 2]!];
    if (within[a]! & within[b]! & within[c]!) continue;
    for (const v of [a, b, c]) {
      if (!kept.has(v)) kept.set(v, kept.size);
      out.push(kept.get(v)!);
    }
  }
  if (out.length === indices.length) return geometry;
  const pick = (data: number[], n: number) =>
    [...kept.keys()].flatMap((v) => data.slice(v * n, v * n + n));
  return {
    ...geometry,
    positions: pick(positions, 3),
    normals: pick(normals, 3),
    indices: out,
    ...(uvs && { uvs: pick(uvs, 2) }),
  };
}
