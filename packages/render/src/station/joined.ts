/**
 * A station seen from far above still has the floor and walls of its cargo hall,
 * the roofs of its hangars and the light behind each window as meshes of their
 * own, because near by each of them can open. From up there none does, so they
 * are one draw together (#766). Nothing in them is left out or made coarser.
 */
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Node } from "@babylonjs/core/node";
import { createCompactMesh, pointsOf } from "../compact-geometry";

/** From a mesh to `owner`, whichever of the nodes between them moved last. */
function placeIn(mesh: Mesh, owner: TransformNode) {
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

/** One mesh in the frame of `owner` with all that `meshes` show; pauses after each of them. */
export function* joinedMesh(
  name: string,
  meshes: readonly Mesh[],
  owner: TransformNode,
): Generator<undefined, Mesh | undefined> {
  let points = 0,
    corners = 0;
  for (const mesh of meshes) {
    points += mesh.getTotalVertices();
    corners += mesh.getTotalIndices();
  }
  if (!corners) return;
  const positions = new Float32Array(points * 3),
    normals = new Float32Array(points * 3),
    colors = new Float32Array(points * 4),
    paints = new Float32Array(points * 2),
    indices =
      points < 65_536 ? new Uint16Array(corners) : new Uint32Array(corners);
  let point = 0,
    corner = 0;
  for (const mesh of meshes) {
    const part = pointsOf(mesh);
    part.transform(placeIn(mesh, owner));
    positions.set(part.positions!, point * 3);
    normals.set(part.normals!, point * 3);
    colors.set(part.colors!, point * 4);
    paints.set(part.uvs2!, point * 2);
    for (const index of part.indices!) indices[corner++] = point + index;
    point += part.positions!.length / 3;
    yield;
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, colors, uvs2: paints, indices });
  const mesh = createCompactMesh(name, owner.getScene(), data, {
    light: "pack",
  });
  mesh.isPickable = false;
  return mesh;
}
