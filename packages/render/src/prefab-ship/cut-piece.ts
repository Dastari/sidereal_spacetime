/**
 * Cuts a piece out of a ship as it is drawn at the moment: its own armour, paint and panel lines, so that
 * what flies off is what was there. The ship itself is not changed.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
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
type Corner = readonly [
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

/** The triangles of one mesh inside of the planes, given in its own frame. */
function clip(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  planes: readonly (readonly number[])[],
) {
  const out: Corner[][] = [],
    away = (i: number, p: readonly number[]) =>
      positions[i * 3]! * p[0]! +
      positions[i * 3 + 1]! * p[1]! +
      positions[i * 3 + 2]! * p[2]! -
      p[3]!;
  triangles: for (let t = 0; t + 2 < indices.length; t += 3) {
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

/**
 * The piece hangs below `skip`, whose own meshes are left out of the search, in its place on the ship. Its
 * origin is the middle of the cut. Nothing when there is nothing of the ship inside.
 */
export function cutPiece(
  root: TransformNode,
  skip: TransformNode,
  cut: Cut,
  role: MeshRole,
): TransformNode | undefined {
  const scene = root.getScene(),
    toShip = root.computeWorldMatrix(true).clone().invert(),
    middle = Vector3.TransformCoordinates(cut.middle, root.getWorldMatrix()),
    found: { area: number; data: () => Mesh }[] = [];
  let shade = 0;
  for (const mesh of root.getChildMeshes()) {
    if (!drawn(mesh, skip)) continue;
    mesh.computeWorldMatrix(true);
    const { centerWorld, radiusWorld } = mesh.getBoundingInfo().boundingSphere;
    // The heights of a ship are small beside its length; this only leaves out what is far off.
    if (
      Math.hypot(centerWorld.x - middle.x, centerWorld.z - middle.z) >
      radiusWorld + 6
    )
      continue;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind),
      indices = mesh.getIndices();
    if (!positions || !indices) continue;
    const place = mesh.getWorldMatrix().multiply(toShip),
      m = place.m,
      shapes = clip(
        positions,
        indices,
        cut.planes.map(([x, y, z, d]) => [
          x * m[0]! + y * m[1]! + z * m[2]!,
          x * m[4]! + y * m[5]! + z * m[6]!,
          x * m[8]! + y * m[9]! + z * m[10]!,
          d - (x * m[12]! + y * m[13]! + z * m[14]!),
        ]),
      );
    if (!shapes.length) continue;
    const corners: Corner[] = [],
      triangles: number[] = [],
      whole = new Map<number, number>();
    for (const shape of shapes) {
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
    if (cut.covered) shade += seenFromAbove(positions, corners, triangles, m);
    found.push({
      area: triangles.length,
      data: () => piece(mesh, corners, triangles, place),
    });
  }
  if (!found.length || shade < (cut.covered ?? 0)) return;
  const node = new TransformNode("ship-piece", scene);
  node.parent = skip;
  node.position.copyFrom(cut.middle);
  canAppear(node);
  /** Copies of a hidden mesh, like the ships near by: the graphics card has the shader for them already. */
  function piece(
    mesh: AbstractMesh,
    corners: readonly Corner[],
    triangles: number[],
    place: Matrix,
  ) {
    const from = ((mesh as InstancedMesh).sourceMesh ?? mesh) as Mesh,
      made = canAppear(new Mesh("ship-piece", scene)),
      at = new Vector3();
    for (const kind of from.getVerticesDataKinds()) {
      const data = mesh.getVerticesData(kind),
        size = from.getVertexBuffer(kind)?.getSize();
      if (!data || !size) continue;
      const values = new Float32Array(corners.length * size);
      corners.forEach(([a, b, c, u, v, w], i) => {
        for (let k = 0; k < size; k++)
          values[i * size + k] =
            data[a * size + k]! * u +
            data[b * size + k]! * v +
            data[c * size + k]! * w;
      });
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
      made.setVerticesData(kind, values, false, size);
    }
    // A mirrored part is turned inside out by its own frame, which the piece has no more.
    if (place.determinant() < 0)
      for (let i = 0; i < triangles.length; i += 3)
        [triangles[i], triangles[i + 1]] = [triangles[i + 1]!, triangles[i]!];
    made.setIndices(triangles);
    made.material = from.material;
    made.sideOrientation = from.sideOrientation;
    made.hasVertexAlpha = from.hasVertexAlpha;
    made.useVertexColors = from.useVertexColors;
    made.receiveShadows = from.receiveShadows;
    made.isPickable = false;
    return setMeshRole(made, role);
  }
  const own = (mesh: AbstractMesh) => {
    mesh.parent = node;
    mesh.isPickable = false;
  };
  for (const { data } of found
    .sort((a, b) => b.area - a.area)
    .slice(0, MOST_PAINTS)) {
    const made = data();
    moldedLightRig(scene).include([made]);
    own(made);
    if (role !== "remote") continue;
    made.isVisible = false;
    const shown = made.createInstance("ship-piece");
    shown.metadata = made.metadata;
    own(shown);
  }
  return node;
}
