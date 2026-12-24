/**
 * Finds surfaces that lie in one plane and share a part of it. A graphics card
 * cannot tell which of the two is in front, so they flicker in shreds as the
 * camera moves. A picture from software often hides that; this computes it.
 *
 * For tests and review pages. Nothing in the game calls it.
 */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import "@babylonjs/core/Meshes/thinInstanceMesh";

type Vec = readonly [number, number, number];

/** Triangles of one thing, all things in the same frame, metres. */
export interface FlatFaces {
  name: string;
  positions: ArrayLike<number>;
  /** They tell the outside of a triangle. */
  normals: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** Paint of a corner. Two surfaces of one paint and one light look the same. */
  paint?(corner: number): string;
  /** Baked light of a corner, 1 when not given. */
  light?(corner: number): number;
}
export interface FlatOverlap {
  /** Names of the two things; the same when a thing meets itself. */
  a: string;
  b: string;
  /** Paints of the two. */
  paints: [string, string];
  areaM2: number;
  /** Middle of the largest shared piece. */
  at: Vec;
  normal: Vec;
  /** Distance between the two surfaces there. */
  gapM: number;
}
export interface FlatOverlapOptions {
  /** Closer than this is one plane, metres. */
  gapM?: number;
  /** Smaller shared areas do not count, square metres. */
  leastM2?: number;
  /** Only what lies in this box: x0, y0, z0, x1, y1, z1. */
  within?: readonly [number, number, number, number, number, number];
  /** Arrows towards the camera. Then only what is seen from one of them counts;
   * without them also what lies inside of other things. */
  towards?: readonly Vec[];
  /** Two surfaces of one paint count when their light differs by this share. */
  lightShare?: number;
}

interface Triangle {
  id: number;
  face: number;
  corners: [Vec, Vec, Vec];
  normal: Vec;
  paint: string;
  light: number;
  least: Vec;
  most: Vec;
}
const CELL_M = 0.5;
/** Cosine of about one degree: a slant within it counts as the same plane. */
const SAME_WAY = 0.99985;

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const mix = (corners: readonly Vec[], pick: (...v: number[]) => number): Vec =>
  [0, 1, 2].map((k) => pick(...corners.map((c) => c[k]!))) as unknown as Vec;

function trianglesOf(
  faces: readonly FlatFaces[],
  within: FlatOverlapOptions["within"],
) {
  const out: Triangle[] = [];
  faces.forEach(({ positions, normals, indices, paint, light }, face) => {
    // Most triangles lie outside the box, so they are left out before anything is built.
    const outside = (a: number, b: number, c: number) => {
      if (!within) return false;
      for (let k = 0; k < 3; k++) {
        const u = positions[a * 3 + k]!,
          v = positions[b * 3 + k]!,
          w = positions[c * 3 + k]!;
        if (
          (u < within[k]! && v < within[k]! && w < within[k]!) ||
          (u > within[k + 3]! && v > within[k + 3]! && w > within[k + 3]!)
        )
          return true;
      }
      return false;
    };
    for (let i = 0; i < indices.length; i += 3) {
      if (outside(indices[i]!, indices[i + 1]!, indices[i + 2]!)) continue;
      const own = [indices[i]!, indices[i + 1]!, indices[i + 2]!],
        corners = own.map((c) => [
          positions[c * 3]!,
          positions[c * 3 + 1]!,
          positions[c * 3 + 2]!,
        ]) as unknown as [Vec, Vec, Vec],
        least = mix(corners, Math.min),
        most = mix(corners, Math.max);
      const raw = cross(
          sub(corners[1], corners[0]),
          sub(corners[2], corners[0]),
        ),
        long = Math.hypot(...raw);
      if (long < 1e-8) continue;
      // The winding differs between files and frames; the normals do not lie.
      const facing = own.reduce(
          (sum, c) =>
            sum +
            raw[0] * normals[c * 3]! +
            raw[1] * normals[c * 3 + 1]! +
            raw[2] * normals[c * 3 + 2]!,
          0,
        ),
        normal = raw.map((v) => (Math.sign(facing) * v) / long) as [
          number,
          number,
          number,
        ];
      if (!facing) continue;
      out.push({
        id: out.length,
        face,
        corners,
        normal,
        paint: paint?.(own[0]!) ?? "",
        light: light
          ? own.reduce((sum, corner) => sum + light(corner), 0) / 3
          : 1,
        least,
        most,
      });
    }
  });
  return out;
}
/** The part of a triangle that lies on another one, seen along its normal. */
function shared(a: Triangle, b: Triangle): Vec[] {
  let left: Vec[] = [...a.corners];
  const [p, q, r] = b.corners,
    turn = Math.sign(dot(cross(sub(q, p), sub(r, p)), a.normal));
  for (const [from, to] of [
    [p, q],
    [q, r],
    [r, p],
  ] as const) {
    const inwards = cross(a.normal, sub(to, from)),
      side = (v: Vec) => turn * dot(inwards, sub(v, from)),
      next: Vec[] = [];
    left.forEach((v, i) => {
      const w = left[(i + 1) % left.length]!,
        [s, t] = [side(v), side(w)];
      if (s >= 0) next.push(v);
      if (s * t < 0) {
        const share = s / (s - t);
        next.push(mix([v, w], (x, y) => x! + (y! - x!) * share));
      }
    });
    if (next.length < 3) return [];
    left = next;
  }
  return left;
}
const areaOf = (shape: readonly Vec[]) => {
  let sum: Vec = [0, 0, 0];
  for (let i = 2; i < shape.length; i++) {
    const n = cross(sub(shape[i - 1]!, shape[0]!), sub(shape[i]!, shape[0]!));
    sum = [sum[0] + n[0], sum[1] + n[1], sum[2] + n[2]];
  }
  return Math.hypot(...sum) / 2;
};
/** Whether a ray meets a triangle, from either side. */
function meets(from: Vec, way: Vec, { corners: [a, b, c] }: Triangle) {
  const u = sub(b, a),
    v = sub(c, a),
    p = cross(way, v),
    det = dot(u, p);
  if (Math.abs(det) < 1e-10) return false;
  const t = sub(from, a),
    s = dot(t, p) / det;
  if (s < 0 || s > 1) return false;
  const q = cross(t, u),
    r = dot(way, q) / det;
  return r >= 0 && r + s <= 1 && dot(v, q) / det > 0;
}

const middleOf = (shape: readonly Vec[]) =>
  mix(shape, (...v) => v.reduce((sum, n) => sum + n, 0) / v.length);

/** Tells whether the way from a point to a far camera is free. */
function viewAlong(way: Vec, triangles: readonly Triangle[]) {
  // Two axes across the view; triangles are sorted by where they show in it. That is only done
  // when somebody looks: most things share no plane with anything.
  const u = cross(way, Math.abs(way[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]),
    v = cross(way, u),
    cell = (point: Vec, axis: Vec) => Math.floor(dot(point, axis) / CELL_M),
    sorted = () => {
      const shown = new Map<string, Triangle[]>();
      for (const triangle of triangles) {
        const [us, vs] = [u, v].map((axis) =>
          triangle.corners.map((corner) => cell(corner, axis)),
        ) as [number[], number[]];
        for (let i = Math.min(...us); i <= Math.max(...us); i++)
          for (let j = Math.min(...vs); j <= Math.max(...vs); j++) {
            const key = `${i},${j}`,
              list = shown.get(key);
            if (list) list.push(triangle);
            else shown.set(key, [triangle]);
          }
      }
      return shown;
    };
  let shown: Map<string, Triangle[]> | undefined;
  return {
    way,
    open: (from: Vec) =>
      !(shown ??= sorted())
        .get(`${cell(from, u)},${cell(from, v)}`)
        ?.some((other) => meets(from, way, other)),
  };
}

/** Things that share a plane, the largest shared area first. */
export function flatOverlaps(
  faces: readonly FlatFaces[],
  {
    gapM = 0.0008,
    leastM2 = 2e-4,
    within,
    towards,
    lightShare = 0.1,
  }: FlatOverlapOptions = {},
): FlatOverlap[] {
  const triangles = trianglesOf(faces, within),
    cells = new Map<string, Triangle[]>(),
    cellsOf = (
      { least, most, normal }: Triangle,
      add: (key: string) => void,
    ) => {
      // Flat things are found by the plane they lie in, then by their place.
      const sizes = normal.map(Math.abs),
        top = Math.max(...sizes),
        axis = sizes.findIndex((v) => v > top - 1e-3),
        [from, to] = [least, most].map((v, end) =>
          v.map((n) => Math.floor((n + (end ? gapM : -gapM)) / CELL_M)),
        ) as [number[], number[]];
      for (let x = from[0]!; x <= to[0]!; x++)
        for (let y = from[1]!; y <= to[1]!; y++)
          for (let z = from[2]!; z <= to[2]!; z++)
            add(`${axis}${normal[axis]! < 0},${x},${y},${z}`);
    };
  for (const triangle of triangles)
    cellsOf(triangle, (key) => {
      const cell = cells.get(key);
      if (cell) cell.push(triangle);
      else cells.set(key, [triangle]);
    });
  const views = towards?.map((way) => viewAlong(way, triangles)),
    seen = (shape: readonly Vec[], normal: Vec) =>
      !views ||
      views.some(({ way, open }) => {
        if (dot(way, normal) < 0.02) return false;
        const middle = middleOf(shape),
          // The middle, and points on the way to each corner.
          points = [
            middle,
            ...shape.map((c) =>
              mix([middle, c], (m, n) => m! + (n! - m!) * 0.8),
            ),
          ];
        return points.some((point) =>
          open(mix([point, normal], (v, n) => v! + n! * (gapM + 1e-4))),
        );
      });
  const found = new Map<string, FlatOverlap & { largest: number }>(),
    counted = new Set<number>();
  for (const cell of cells.values())
    for (let i = 1; i < cell.length; i++)
      for (let j = 0; j < i; j++) {
        const a = cell[i]!,
          b = cell[j]!;
        if (dot(a.normal, b.normal) < SAME_WAY) continue;
        if (
          a.paint === b.paint &&
          Math.abs(a.light - b.light) <= lightShare * Math.max(a.light, b.light)
        )
          continue;
        if (
          [0, 1, 2].some(
            (k) =>
              a.least[k]! > b.most[k]! + gapM ||
              b.least[k]! > a.most[k]! + gapM,
          )
        )
          continue;
        const shape = shared(a, b);
        if (shape.length < 3) continue;
        const area = areaOf(shape);
        if (area < 1e-8) continue;
        const at = middleOf(shape),
          gap = Math.abs(dot(b.normal, sub(at, b.corners[0])));
        if (gap > gapM) continue;
        const [first, last] =
            faces[a.face]!.name <= faces[b.face]!.name ? [a, b] : [b, a],
          key = [
            first.face,
            last.face,
            first.paint,
            last.paint,
            ...a.normal.map((v) => v.toFixed(2)),
            Math.round(dot(a.normal, a.corners[0]) * 100),
          ].join();
        // The same pair can stand in two cells; its area counts once.
        const pair = a.id * triangles.length + b.id;
        if (counted.has(pair)) continue;
        counted.add(pair);
        const known = found.get(key);
        if (!seen(shape, a.normal)) continue;
        if (known) {
          known.areaM2 += area;
          if (area > known.largest)
            Object.assign(known, { largest: area, at, gapM: gap });
        } else
          found.set(key, {
            a: faces[first.face]!.name,
            b: faces[last.face]!.name,
            paints: [first.paint, last.paint],
            areaM2: area,
            at,
            normal: a.normal,
            gapM: gap,
            largest: area,
          });
      }
  return [...found.values()]
    .filter(({ areaM2 }) => areaM2 >= leastM2)
    .sort((a, b) => b.areaM2 - a.areaM2)
    .map(({ largest: _, ...overlap }) => overlap);
}

export interface OpenBack {
  name: string;
  /** Paint of the triangle seen from behind. */
  paint: string;
  areaM2: number;
  at: Vec;
}
/** Triangles whose back a camera sees: there a thing has no end and one looks into
 * its dark inside. `faces` are all things that can stand before them. */
export function openBacks(
  faces: readonly FlatFaces[],
  { within, towards = [] }: Pick<FlatOverlapOptions, "within" | "towards">,
): OpenBack[] {
  // What stands a little outside the box still hides what is in it.
  const triangles = trianglesOf(
      faces,
      within?.map((v, k) => (k < 3 ? v - 1 : v + 1)) as typeof within,
    ),
    inside = ({ least, most }: Triangle) =>
      !within ||
      [0, 1, 2].every(
        (k) => most[k]! >= within[k]! && least[k]! <= within[k + 3]!,
      ),
    found = new Map<string, OpenBack & { largest: number }>();
  for (const way of towards) {
    const { open } = viewAlong(way, triangles);
    for (const triangle of triangles) {
      const { corners, normal, face, paint } = triangle;
      if (dot(way, normal) > -0.05 || !inside(triangle)) continue;
      const at = middleOf(corners);
      // Seen through the triangle itself: start a little towards the camera.
      if (!open(mix([at, way], (v, n) => v! + n! * 1e-3))) continue;
      const { name } = faces[face]!,
        area = areaOf(corners),
        key = `${face},${paint}`,
        known = found.get(key);
      if (!known)
        found.set(key, { name, paint, areaM2: area, at, largest: area });
      else {
        known.areaM2 += area;
        if (area > known.largest) Object.assign(known, { largest: area, at });
      }
    }
  }
  return [...found.values()]
    .sort((a, b) => b.areaM2 - a.areaM2)
    .map(({ largest: _, ...back }) => back);
}

/** What a finished mesh really draws, every thin instance of it, in the frame of
 * the scene. The paint is the field of the paint table a corner reads. */
export function meshFaces(mesh: Mesh): FlatFaces[] {
  const positions = mesh.getVerticesData("position"),
    normals = mesh.getVerticesData("normal"),
    indices = mesh.getIndices();
  if (!positions || !normals || !indices) return [];
  const paints = mesh.getVerticesData("uv2"),
    colors = mesh.getVerticesData("color"),
    world = mesh.computeWorldMatrix(true),
    places = mesh.thinInstanceCount
      ? mesh
          .thinInstanceGetWorldMatrices()
          .slice(0, mesh.thinInstanceCount)
          .map((own) => own.multiply(world))
      : [world];
  return places.map((place) => {
    const moved = new Array<number>(positions.length),
      turned = new Array<number>(normals.length),
      out = Vector3.Zero(),
      upright = Matrix.Transpose(Matrix.Invert(place));
    for (let i = 0; i < positions.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        positions[i]!,
        positions[i + 1]!,
        positions[i + 2]!,
        place,
        out,
      ).toArray(moved, i);
      Vector3.TransformNormalFromFloatsToRef(
        normals[i]!,
        normals[i + 1]!,
        normals[i + 2]!,
        upright,
        out,
      ).toArray(turned, i);
    }
    return {
      name: mesh.name,
      positions: moved,
      normals: turned,
      indices,
      paint: (corner) =>
        `${mesh.material?.name ?? ""}:${paints ? `${paints[corner * 2]!.toFixed(4)},${paints[corner * 2 + 1]!.toFixed(4)}` : ""}`,
      light: colors ? (corner) => colors[corner * 4]! : undefined,
    };
  });
}
