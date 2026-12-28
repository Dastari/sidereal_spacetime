/**
 * Cuts a piece out of a ship as it is drawn at the moment: its own armour, paint and panel lines, so that
 * what flies off is what was there. The ship itself is not changed.
 *
 * A large hull has a hundred thousand triangles. All of them at once held up the picture for 4 to 40 ms in
 * the moment of a hit, so a cut is work in small steps (`cutting`), done a little in each picture. The search
 * for the surface under a hole (`surfaceNear`) goes the same way: seven rays through all of the hull took more.
 */
import type { DataArray } from "@babylonjs/core/types";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import {
  EnumerateFloatValues,
  GetFloatData,
} from "@babylonjs/core/Buffers/bufferUtils";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { canAppear } from "../appear-fade";
import { setMeshRole, type MeshRole } from "../mesh-roles";
import { moldedLightRig } from "../molded-plastic";
import { darkCover } from "./remote-dark";

/** What lies inside of all planes, in the frame of the ship: x·nx + y·ny + z·nz <= d. */
export interface Cut {
  /** Of the area inside of the walls so much must be covered from above, or there is no piece: a pane or an
   * open bay leaves only bare frames. */
  readonly covered?: number;
  readonly middle: Vector3;
  readonly planes: readonly (readonly [
    nx: number,
    ny: number,
    nz: number,
    d: number,
  ])[];
}
/** A corner of the cut surface: where it lies between the corners of one triangle. */
export type Corner = readonly [
  a: number,
  b: number,
  c: number,
  u: number,
  v: number,
  w: number,
];
/** Larger things are painted first; what is small on them is left out after so many. */
const MOST_PAINTS = 3;

/** An upright box, turned round its middle. */
export function boxCut(
  middle: Vector3,
  halfX: number,
  halfZ: number,
  low: number,
  high: number,
  turn = 0,
): Cut {
  const c = Math.cos(turn),
    s = Math.sin(turn);
  return prismCut(
    middle,
    [
      [halfX, halfZ],
      [-halfX, halfZ],
      [-halfX, -halfZ],
      [halfX, -halfZ],
    ].map(([x, z]) => [x! * c - z! * s, x! * s + z! * c]),
    low,
    high,
  );
}
/** Upright walls through the corners of a convex outline round `middle`, between two heights. */
export function prismCut(
  middle: Vector3,
  outline: readonly (readonly number[])[],
  low: number,
  high: number,
): Cut {
  return {
    middle,
    planes: [
      [0, 1, 0, high],
      [0, -1, 0, -low],
      ...outline.map(([x, z], i) => {
        const [p, q] = outline[(i + 1) % outline.length]!,
          l = Math.hypot(p! - x!, q! - z!) || 1;
        let nx = (q! - z!) / l,
          nz = -(p! - x!) / l;
        // Away from the middle, whichever way round the outline runs.
        if (nx * x! + nz * z! < 0) [nx, nz] = [-nx, -nz];
        return [
          nx,
          0,
          nz,
          nx * (middle.x + x!) + nz * (middle.z + z!),
        ] as const;
      }),
    ],
  };
}

/** Triangles, or corners, between two looks at the clock. */
export const A_STEP = 1200;

/** The triangles of one mesh inside of the planes, given in its own frame. */
function* clip(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  planes: readonly (readonly number[])[],
): Generator<void, Corner[][]> {
  const out: Corner[][] = [],
    away = (i: number, p: readonly number[]) =>
      positions[i * 3]! * p[0]! +
      positions[i * 3 + 1]! * p[1]! +
      positions[i * 3 + 2]! * p[2]! -
      p[3]!;
  triangles: for (let t = 0; t + 2 < indices.length; t += 3) {
    if (t && t % (3 * A_STEP) === 0) yield;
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

/** Square metres of the triangles as they lie in the plan. Those of a closed skin over the cut fill it once. */
function seenFromAbove(
  p: ArrayLike<number>,
  corners: readonly Corner[],
  triangles: readonly number[],
  m: ArrayLike<number>,
) {
  const at = (i: number) => {
    const [a, b, c, u, v, w] = corners[i]!,
      [x, y, z] = [0, 1, 2].map(
        (k) => p[a * 3 + k]! * u + p[b * 3 + k]! * v + p[c * 3 + k]! * w,
      ) as [number, number, number];
    return [
      x * m[0]! + y * m[4]! + z * m[8]!,
      x * m[2]! + y * m[6]! + z * m[10]!,
    ] as const;
  };
  let sum = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at(triangles[i + k]!));
    // Undersides look the other way and take nothing off.
    sum += Math.abs(
      (b![0] - a![0]) * (c![1] - a![1]) - (b![1] - a![1]) * (c![0] - a![0]),
    );
  }
  return sum / 2;
}

/** The name of what came off a ship. It drifts away, so nobody may take it for a part of the hull. */
export const SHIP_PIECE = "ship-piece";

const drawn = (mesh: AbstractMesh, skip: TransformNode) => {
  const { material } = mesh,
    source = ((mesh as InstancedMesh).sourceMesh ?? mesh) as Mesh;
  return (
    material instanceof PBRMaterial &&
    material.alpha === 1 &&
    !material.needAlphaBlending() &&
    mesh.isVisible &&
    mesh.layerMask !== 0 &&
    mesh.getTotalVertices() > 0 &&
    !source.hasThinInstances &&
    mesh.isEnabled() &&
    !mesh.isDescendantOf(skip) &&
    // Lamps and panes are small, and nothing on a torn piece has power.
    !["lamp", "glass"].includes(darkCover(source) ?? "")
  );
};

/** Reads single corners. The buffers of a hull are packed, and to unpack all of one takes longer than a cut. */
function reader(buffer: VertexBuffer) {
  const data = buffer.getData(),
    { type, byteOffset, byteStride, normalized } = buffer,
    size = buffer.getSize();
  if (!data) return;
  if (data instanceof Float32Array && type === VertexBuffer.FLOAT)
    return (corner: number, k: number) =>
      data[(byteOffset + corner * byteStride) / 4 + k]!;
  let last = -1;
  const values = new Float32Array(size);
  return (corner: number, k: number) => {
    if (corner !== last)
      EnumerateFloatValues(
        ...([data, byteOffset + corner * byteStride, byteStride] as const),
        ...([size, type, size, normalized] as const),
        (found) => values.set(found),
      );
    last = corner;
    return values[k]!;
  };
}

/** The meshes of a ship round a place on it, with all that a cut reads: a mesh may be gone before the end. */
function* meshesNear(
  root: TransformNode,
  accept: (mesh: AbstractMesh) => boolean,
  at: Vector3,
) {
  const toShip = root.computeWorldMatrix(true).clone().invert(),
    middle = Vector3.TransformCoordinates(at, root.getWorldMatrix());
  const near = root.getChildMeshes().flatMap((mesh) => {
    if (!accept(mesh)) return [];
    mesh.computeWorldMatrix(true);
    const { centerWorld, radiusWorld } = mesh.getBoundingInfo().boundingSphere;
    // The heights of a ship are small beside its length; this only leaves out what is far off.
    if (
      Math.hypot(centerWorld.x - middle.x, centerWorld.z - middle.z) >
      radiusWorld + 6
    )
      return [];
    const from = ((mesh as InstancedMesh).sourceMesh ?? mesh) as Mesh,
      indices = from.getIndices(),
      buffer = from.getVertexBuffer(VertexBuffer.PositionKind),
      raw = buffer?.getData();
    if (!indices || !buffer || !raw) return [];
    return {
      ...{ from, material: from.material, indices, buffer, raw },
      count: from.getTotalVertices(),
      place: mesh.getWorldMatrix().multiply(toShip),
      positions:
        raw instanceof Float32Array &&
        buffer.type === VertexBuffer.FLOAT &&
        buffer.byteStride === 12 &&
        !buffer.byteOffset
          ? raw
          : undefined,
      data: from.getVerticesDataKinds().flatMap((kind) => {
        const one = from.getVertexBuffer(kind),
          // What is told for each copy is not of a corner.
          read = one && !one.getIsInstanced() && reader(one);
        return read ? { kind, read, size: one.getSize() } : [];
      }),
    };
  });
  for (const { buffer, raw, count, positions, ...mesh } of near) {
    yield;
    yield {
      ...mesh,
      positions: positions ?? (yield* unpacked(buffer, raw, count)),
    };
  }
}
/** The corners of hulls that were read not long ago: a lost ship is cut in many pieces. */
const read = new WeakMap<VertexBuffer, WeakRef<Float32Array>>();
export function* unpacked(
  buffer: VertexBuffer,
  raw: DataArray,
  count: number,
  size = 3,
): Generator<void, Float32Array> {
  const known = read.get(buffer)?.deref();
  if (known) return known;
  const { type, byteOffset, byteStride, normalized } = buffer,
    all = new Float32Array(count * size),
    step = 2 * A_STEP;
  for (let i = 0; i < count; i += step) {
    if (i) yield;
    all.set(
      GetFloatData(
        ...([
          raw,
          size,
          type,
          byteOffset + i * byteStride,
          byteStride,
        ] as const),
        ...([normalized, Math.min(step, count - i)] as const),
      ),
      i * size,
    );
  }
  read.set(buffer, new WeakRef(all));
  return all;
}
type NearMesh = Exclude<
  ReturnType<typeof meshesNear> extends Generator<infer T> ? T : never,
  void
>;

/** Planes of the ship in the frame of one of its meshes. */
const inMesh = (planes: Cut["planes"], m: ArrayLike<number>) =>
  planes.map(([x, y, z, d]) => [
    x * m[0]! + y * m[1]! + z * m[2]!,
    x * m[4]! + y * m[5]! + z * m[6]!,
    x * m[8]! + y * m[9]! + z * m[10]!,
    d - (x * m[12]! + y * m[13]! + z * m[14]!),
  ]);

/** The surface of a ship inside of a cut, in the frame of the ship, to be looked at along lines. */
export function* surfaceNear(
  root: TransformNode,
  skip: TransformNode,
  cut: Cut,
): Generator<
  void,
  (from: Vector3, along: Vector3) => SurfacePoint | undefined
> {
  const triangles: Vector3[] = [];
  for (const mesh of meshesNear(
    root,
    (mesh) =>
      mesh.isVisible &&
      mesh.isEnabled() &&
      mesh.getTotalVertices() > 0 &&
      !mesh.isDescendantOf(skip),
    cut.middle,
  )) {
    yield;
    if (!mesh) continue;
    const { positions: p, place } = mesh;
    for (const [corner] of yield* clip(
      ...([p, mesh.indices, inMesh(cut.planes, place.m)] as const),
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

/** All of a cut at once: only where no picture waits for it. */
export function cutPiece(...of: Parameters<typeof cutting>) {
  const work = cutting(...of);
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

/**
 * The piece hangs below `skip`, whose own meshes are left out of the search, in its place on the ship. Its
 * origin is the middle of the cut. Nothing when there is nothing of the ship inside.
 * What is there when it begins is cut, also if the ship leaves it out of the picture meanwhile.
 */
export function* cutting(
  root: TransformNode,
  skip: TransformNode,
  cut: Cut,
  role: MeshRole,
): Generator<void, TransformNode | undefined> {
  const scene = root.getScene();
  const found: {
    mesh: NearMesh;
    corners: Corner[];
    triangles: number[];
  }[] = [];
  let shade = 0;
  for (const mesh of meshesNear(root, (one) => drawn(one, skip), cut.middle)) {
    yield;
    if (!mesh) continue;
    const { m } = mesh.place,
      shapes = yield* clip(
        ...([mesh.positions, mesh.indices, inMesh(cut.planes, m)] as const),
      );
    if (!shapes.length) continue;
    const corners: Corner[] = [],
      triangles: number[] = [],
      whole = new Map<number, number>();
    for (const [i, shape] of shapes.entries()) {
      if (i && i % A_STEP === 0) yield;
      const at = shape.map((corner) => {
        const n = corner.indexOf(1, 3);
        // A corner of the mesh itself is shared, one on a cut is not.
        if (n < 0) return corners.push(corner) - 1;
        const vertex = corner[n - 3]!;
        let known = whole.get(vertex);
        if (known === undefined)
          whole.set(vertex, (known = corners.push(corner) - 1));
        return known;
      });
      for (let i = 2; i < at.length; i++)
        triangles.push(at[0]!, at[i - 1]!, at[i]!);
    }
    if (cut.covered) {
      yield;
      shade += seenFromAbove(mesh.positions, corners, triangles, m);
    }
    found.push({ mesh, corners, triangles });
  }
  if (!found.length || shade < (cut.covered ?? 0)) return;
  const node = new TransformNode(SHIP_PIECE, scene);
  node.parent = skip;
  node.position.copyFrom(cut.middle);
  // Not seen before all of it is there.
  node.setEnabled(false);
  canAppear(node);
  /** Copies of a hidden mesh, like the ships near by: the graphics card has the shader for them already. */
  function* piece({
    mesh: { from, material, data, place },
    corners,
    triangles,
  }: (typeof found)[number]): Generator<void, Mesh> {
    const at = new Vector3(),
      parts: { kind: string; values: Float32Array; size: number }[] = [];
    for (const { kind, read, size } of data) {
      yield;
      const values = new Float32Array(corners.length * size);
      const step = Math.ceil(A_STEP / size);
      for (const [i, [a, b, c, u, v, w]] of corners.entries()) {
        if (i && i % step === 0) yield;
        // Most corners are whole ones of the ship.
        const one = u === 1 ? a : v === 1 ? b : w === 1 ? c : undefined;
        if (one !== undefined)
          for (let k = 0; k < size; k++) values[i * size + k] = read(one, k);
        else
          for (const [corner, share] of [
            [a, u],
            [b, v],
            [c, w],
          ] as const)
            for (let k = 0; k < size; k++)
              values[i * size + k] =
                values[i * size + k]! + read(corner, k) * share;
      }
      if (kind === VertexBuffer.PositionKind)
        for (let i = 0; i < values.length; i += 3) {
          Vector3.TransformCoordinatesFromFloatsToRef(
            ...([values[i]!, values[i + 1]!, values[i + 2]!] as const),
            ...([place, at] as const),
          );
          at.subtractInPlace(cut.middle).toArray(values, i);
        }
      else if (
        kind === VertexBuffer.NormalKind ||
        kind === VertexBuffer.TangentKind
      )
        for (let i = 0; i < values.length; i += size) {
          Vector3.TransformNormalFromFloatsToRef(
            ...([values[i]!, values[i + 1]!, values[i + 2]!] as const),
            ...([place, at] as const),
          );
          at.normalize().toArray(values, i);
        }
      // The light of the engines, on the simple version of a ship.
      else if (kind === VertexBuffer.UV2Kind) values.fill(0);
      parts.push({ kind, values, size });
    }
    // A mirrored part is turned inside out by its own frame, which the piece has no more.
    if (place.determinant() < 0)
      for (let i = 0; i < triangles.length; i += 3)
        [triangles[i], triangles[i + 1]] = [triangles[i + 1]!, triangles[i]!];
    // A paint without colours in its corners gets white ones: then it has the shader of the torn hull.
    if (!parts.some(({ kind }) => kind === VertexBuffer.ColorKind))
      parts.push({
        ...{ kind: VertexBuffer.ColorKind, size: 4 },
        values: new Float32Array(corners.length * 4).fill(1),
      });
    yield;
    const made = canAppear(new Mesh(SHIP_PIECE, scene));
    made.parent = node;
    for (const { kind, values, size } of parts) {
      made.setVerticesData(kind, values, false, size);
      yield;
    }
    made.setIndices(triangles);
    made.material = material;
    made.sideOrientation = from.sideOrientation;
    made.hasVertexAlpha = from.hasVertexAlpha;
    made.receiveShadows = from.receiveShadows;
    made.isPickable = false;
    return setMeshRole(made, role);
  }
  try {
    for (const one of found
      .sort((a, b) => b.triangles.length - a.triangles.length)
      .slice(0, MOST_PAINTS)) {
      const made = yield* piece(one);
      yield;
      moldedLightRig(scene).include([made]);
      if (role !== "remote") continue;
      made.isVisible = false;
      const shown = made.createInstance(SHIP_PIECE);
      shown.metadata = made.metadata;
      shown.parent = node;
      shown.isPickable = false;
    }
    node.setEnabled(true);
    return node;
  } finally {
    // Given up half way.
    if (!node.isEnabled(false)) node.dispose();
  }
}
