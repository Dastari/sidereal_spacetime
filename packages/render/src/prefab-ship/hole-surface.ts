/** CPU-only hull search shared by a worker and the frame-budget fallback. */
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Cut } from "./cut-piece";
/** A corner of the cut surface: where it lies between the corners of one triangle. */
export type Corner = readonly [
  a: number,
  b: number,
  c: number,
  u: number,
  v: number,
  w: number,
];
/** Triangles, or corners, between two looks at the clock. */
export const A_STEP = 1200;

/** The triangles of one mesh inside of the planes, given in its own frame. */
export function* clip(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  planes: readonly (readonly number[])[],
  blocks?: Bounds[],
): Generator<void, Corner[][]> {
  const out: Corner[][] = [],
    away = (i: number, p: readonly number[]) =>
      positions[i * 3]! * p[0]! +
      positions[i * 3 + 1]! * p[1]! +
      positions[i * 3 + 2]! * p[2]! -
      p[3]!;
  triangles: for (let t = 0; t + 2 < indices.length; t += 3) {
    if (t && t % (3 * A_STEP) === 0) yield;
    if (blocks && t % BLOCK === 0 && outside(blocks[t / BLOCK]!, planes)) {
      t += BLOCK - 3;
      continue;
    }
    const a = indices[t]!,
      b = indices[t + 1]!,
      c = indices[t + 2]!;
    let crossed = false;
    for (const p of planes) {
      const da = away(a, p),
        db = away(b, p),
        dc = away(c, p);
      if (da > 0 && db > 0 && dc > 0) continue triangles;
      crossed ||= da > 0 || db > 0 || dc > 0;
    }
    let shape: Corner[] = [
      [a, b, c, 1, 0, 0],
      [a, b, c, 0, 1, 0],
      [a, b, c, 0, 0, 1],
    ];
    if (crossed)
      for (const p of planes) {
        const d = [away(a, p), away(b, p), away(c, p)],
          far = (k: Corner) => k[3] * d[0]! + k[4] * d[1]! + k[5] * d[2]!,
          next: Corner[] = [];
        shape.forEach((from, i) => {
          const to = shape[(i + 1) % shape.length]!,
            f = far(from),
            g = far(to);
          if (f <= 0) next.push(from);
          if (f <= 0 === g <= 0) return;
          const k = f / (f - g),
            mix = (n: 3 | 4 | 5) => from[n] + (to[n] - from[n]) * k;
          next.push([a, b, c, mix(3), mix(4), mix(5)]);
        });
        if ((shape = next).length < 3) continue triangles;
      }
    out.push(shape);
  }
  return out;
}

/** Planes of the ship in the frame of one of its meshes. */
export const inMesh = (planes: Cut["planes"], m: ArrayLike<number>) =>
  planes.map(([x, y, z, d]) => [
    x * m[0]! + y * m[1]! + z * m[2]!,
    x * m[4]! + y * m[5]! + z * m[6]!,
    x * m[8]! + y * m[9]! + z * m[10]!,
    d - (x * m[12]! + y * m[13]! + z * m[14]!),
  ]);

// Index consecutive triangles, so clipping preserves ties at shared edges.
// Only the worker builds this table, once per immutable source, in mesh space.
const BLOCK = 3 * 100;
type Bounds = [number, number, number, number, number, number];
export function indexSurface({ positions, indices }: SurfaceMesh) {
  const blocks: Bounds[] = [];
  for (let start = 0; start < indices.length; start += BLOCK) {
    const b: Bounds = [
      Infinity,
      Infinity,
      Infinity,
      -Infinity,
      -Infinity,
      -Infinity,
    ];
    for (let t = start; t < Math.min(start + BLOCK, indices.length); t++) {
      const i = indices[t]! * 3;
      for (let k = 0; k < 3; k++) {
        const x = positions[i + k]!;
        b[k] = Math.min(b[k]!, x);
        b[k + 3] = Math.max(b[k + 3]!, x);
      }
    }
    blocks.push(b);
  }
  return blocks;
}
function outside(b: Bounds, planes: readonly (readonly number[])[]) {
  for (const p of planes) {
    const x = p[0]!,
      y = p[1]!,
      z = p[2]!;
    if (
      x * b[x < 0 ? 3 : 0] + y * b[y < 0 ? 4 : 1] + z * b[z < 0 ? 5 : 2] >
      p[3]!
    )
      return true;
  }
  return false;
}
export interface SurfaceMesh {
  blocks?: Bounds[];
  fixed?: boolean;
  positions: Float32Array;
  indices: ArrayLike<number>;
  matrix: ArrayLike<number>;
}
export interface Probe {
  meshes: SurfaceMesh[];
  planes: Cut["planes"];
  from: number[];
  along: number[];
  side: number[];
  out: number[];
  radius: number;
  flight: boolean;
  torn: boolean;
  roof: number;
  fallback: number[];
}
function* near(
  meshes: SurfaceMesh[],
  planes: Cut["planes"],
): Generator<
  void,
  (from: Vector3, along: Vector3) => SurfacePoint | undefined
> {
  const triangles: Vector3[] = [];
  for (const { positions: p, indices, matrix, blocks } of meshes) {
    yield;
    const place = Matrix.FromArray(matrix);
    for (const [corner] of yield* clip(
      p,
      indices,
      inMesh(planes, place.m),
      blocks,
    ))
      for (let k = 0; k < 3; k++) {
        const i = corner![k]! * 3;
        triangles.push(
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...([p[i]!, p[i + 1]!, p[i + 2]!, place] as const),
            new Vector3(),
          ),
        );
      }
  }
  return (from, along) => {
    let best = Infinity,
      normal: Vector3 | undefined;
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i]!,
        ab = triangles[i + 1]!.subtract(a),
        ac = triangles[i + 2]!.subtract(a),
        h = Vector3.Cross(along, ac),
        det = Vector3.Dot(ab, h);
      if (Math.abs(det) < 1e-9) continue;
      const s = from.subtract(a),
        u = Vector3.Dot(s, h) / det,
        q = Vector3.Cross(s, ab),
        v = Vector3.Dot(along, q) / det,
        far = Vector3.Dot(ac, q) / det;
      if (u < 0 || v < 0 || u + v > 1 || far < 0 || far >= best) continue;
      best = far;
      normal = Vector3.Cross(ab, ac);
    }
    if (!normal) return;
    normal.normalize();
    return {
      at: from.add(along.scale(best)),
      normal: Vector3.Dot(normal, along) > 0 ? normal.negate() : normal,
    };
  };
}
export interface SurfacePoint {
  at: Vector3;
  /** Against the line it was found along. */
  normal: Vector3;
}

/** Where a hole of an open room bites into the roof: this far in from its place on the shoulder, metres. */
const BITE_M = 0.5;
export function* locate(probe: Probe) {
  const { radius, flight, torn, roof } = probe;
  const from = Vector3.FromArray(probe.from),
    along = Vector3.FromArray(probe.along),
    side = Vector3.FromArray(probe.side),
    out = Vector3.FromArray(probe.out);
  const rise = Vector3.Cross(along, side).normalize();
  const surface = yield* near(probe.meshes, probe.planes);
  const spot =
    surface(from, along) ??
    (flight
      ? { at: Vector3.FromArray(probe.fallback), normal: along.negate() }
      : undefined);
  if (!spot) return;
  // Somewhere between the surface it lies on and the way it looks best.
  if (flight)
    spot.normal = spot.normal.scale(0.45).add(along.scale(-0.55)).normalize();
  // It lies on the highest bump under it, or that would stand in the hole.
  for (let look = 1; look < 7; look++) {
    const a = (look / 6) * Math.PI * 2,
      found = surface(
        from
          .add(side.scale(Math.cos(a) * radius))
          .add(rise.scale(Math.sin(a) * radius)),
        along,
      );
    if (!found) continue;
    const up = Vector3.Dot(found.at.subtract(spot.at), spot.normal);
    if (up > 0 && up < (torn ? 0.8 : 0.35))
      spot.at.addInPlace(spot.normal.scale(up));
  }
  // The edge of the roof above it, for whoever looks straight down.
  const edge =
    flight && !torn
      ? surface(
          new Vector3(spot.at.x, roof + 1.5, spot.at.z).subtract(
            out.scale(BITE_M),
          ),
          Vector3.Down(),
        )?.at
      : undefined;

  return {
    at: spot.at.asArray(),
    normal: spot.normal.asArray(),
    edge: edge?.asArray(),
  };
}
