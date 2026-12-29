/**
 * A station seen from far above still has the floor and walls of its cargo hall,
 * the roofs of its hangars and the light behind each window as meshes of their
 * own, because near by each of them can open. From up there none does, so they
 * are one draw together (#766). Nothing in them is left out or made coarser.
 */
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Node } from "@babylonjs/core/node";
import {
  createCompactMesh,
  hasPackedLight,
  pointsOf,
} from "../compact-geometry";
export { joinPackedMeshes } from "./geometry-core";

const KINDS = [
  ["positions", 3],
  ["normals", 3],
  ["colors", 4],
  ["uvs", 2],
  ["uvs2", 2],
] as const;

export const sourceOf = (mesh: AbstractMesh) =>
  mesh instanceof InstancedMesh ? mesh.sourceMesh : (mesh as Mesh);

/** Puts some of the points in place, as the graphics card would. */
function* moveSteps(
  positions: Float32Array,
  normals: Float32Array,
  first: number,
  count: number,
  place: Matrix,
): Generator<undefined, void> {
  if (place.isIdentity()) return;
  // What is pressed flat keeps its light only with the inverse on its normals.
  const turn = Matrix.Transpose(Matrix.Invert(place)),
    at = new Vector3();
  const end = (first + count) * 3;
  for (let i = first * 3, done = 0; i < end; i += 3, done++) {
    if (done && done % 4096 === 0) yield;
    Vector3.TransformCoordinatesFromFloatsToRef(
      positions[i]!,
      positions[i + 1]!,
      positions[i + 2]!,
      place,
      at,
    );
    at.toArray(positions, i);
    Vector3.TransformNormalFromFloatsToRef(
      normals[i]!,
      normals[i + 1]!,
      normals[i + 2]!,
      turn,
      at,
    );
    at.normalize().toArray(normals, i);
  }
}

/** From a mesh to `owner`, whichever of the nodes between them moved last. */
function placeIn(mesh: AbstractMesh, owner: TransformNode) {
  let place = Matrix.Identity();
  for (
    let node: Node | null = mesh;
    node && node !== owner;
    node = node.parent
  ) {
    const { scaling, rotationQuaternion, rotation, position } =
      node as TransformNode;
    place = place.multiply(
      Matrix.Compose(
        scaling,
        rotationQuaternion ?? Quaternion.FromEulerVector(rotation),
        position,
      ),
    );
  }
  return place;
}

/** One mesh in the frame of `owner` with all that `meshes` show; pauses after each of them.
 * They have one material and the same kinds of points, kept in the same form. */
export function* joinedMesh(
  name: string,
  meshes: readonly AbstractMesh[],
  owner: TransformNode,
): Generator<undefined, Mesh | undefined> {
  let points = 0,
    corners = 0;
  for (const mesh of meshes) {
    points += mesh.getTotalVertices();
    corners += mesh.getTotalIndices();
  }
  if (!corners) return;
  const data = new VertexData(),
    indices =
      points < 65_536 ? new Uint16Array(corners) : new Uint32Array(corners);
  data.indices = indices;
  // Copies of one mesh have the same points in other places.
  const read = new Map<Mesh, VertexData>();
  let point = 0,
    corner = 0;
  for (const mesh of meshes) {
    const source = sourceOf(mesh);
    let part = read.get(source);
    if (!part) {
      read.set(source, (part = pointsOf(source)));
      if ((part.positions?.length ?? 0) > 15_000) yield;
    }
    for (const [kind, size] of KINDS) {
      const from = part[kind];
      if (!from) continue;
      const to = (data[kind] ??= new Float32Array(points * size));
      (to as Float32Array).set(from, point * size);
    }
    const place = placeIn(mesh, owner);
    yield* moveSteps(
      data.positions as Float32Array,
      data.normals as Float32Array,
      point,
      part.positions!.length / 3,
      place,
    );
    // A mirrored one shows the other side of its triangles.
    const flip = place.determinant() < 0 ? 1 : 0;
    for (let i = 0; i < part.indices!.length; i += 3) {
      indices[corner++] = point + part.indices![i]!;
      indices[corner++] = point + part.indices![i + 1 + flip]!;
      indices[corner++] = point + part.indices![i + 2 - flip]!;
    }
    point += part.positions!.length / 3;
    yield;
  }
  yield;
  const scene = owner.getScene();
  let mesh: Mesh;
  // Light packed into bytes is read by the materials of a station only: the guns keep plain colours.
  if (hasPackedLight(sourceOf(meshes[0]!)))
    mesh = createCompactMesh(name, scene, data, { light: "pack" });
  else data.applyToMesh((mesh = new Mesh(name, scene)));
  mesh.isPickable = false;
  return mesh;
}
