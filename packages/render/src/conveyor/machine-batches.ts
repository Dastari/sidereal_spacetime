/** Draws the machines of one line together (#1402). What stands still becomes one mesh for
 * each material of the whole line. A part that moves, or a lamp, is drawn once for all
 * machines that have the same one, each at its own place and in its own pose.
 *
 * The meshes of the machines stay where they are, for picking and for the outline of one
 * machine, but no camera draws them. */
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Matrix, Quaternion } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { Batch } from "./assets";
import type { MachineView } from "./machines";

/** Every file brings its own copy of the same few materials. */
function looksOf(mesh: Mesh) {
  const m = mesh.material as PBRMaterial;
  return JSON.stringify([
    m.name,
    m.albedoColor?.asArray(),
    m.emissiveColor?.asArray(),
    [m.metallic, m.roughness, m.emissiveIntensity, m.alpha],
    [m.backFaceCulling, mesh.sideOrientation],
    m.getActiveTextures().map((t) => t.uniqueId),
    mesh.getVerticesDataKinds().sort(),
  ]);
}
type Shape = { key: string; corner: readonly [number, number, number] };
const shapes = new WeakMap<object, Shape>();
/** Two meshes with the same triangles have the same key, also when one file has them at
 * another spot: the corner says where. */
function shapeOf(mesh: Mesh): Shape {
  const known = shapes.get(mesh.geometry!);
  if (known) return known;
  let hash = 2166136261;
  const mix = (n: number) => (hash = Math.imul(hash ^ Math.round(n), 16777619));
  const at = mesh.getVerticesData("position")!;
  const corner: [number, number, number] = [Infinity, Infinity, Infinity];
  at.forEach((v, i) => (corner[i % 3] = Math.min(corner[i % 3]!, v)));
  at.forEach((v, i) => mix((v - corner[i % 3]!) * 1e3));
  mesh.getVerticesData("normal")?.forEach((v) => mix(v * 1e2));
  mesh.getIndices()!.forEach(mix);
  const key = `${at.length}:${mesh.getTotalIndices()}:${hash >>> 0}`;
  const shape = { key, corner };
  shapes.set(mesh.geometry!, shape);
  return shape;
}

/** Where a moving part is: fixed steps and moving nodes in turn, from the part up. */
type Pose = { steps: (Matrix | TransformNode)[]; at: Matrix; shown: boolean };
const LOCAL = new Matrix(),
  TURN = new Quaternion();
function localOf(node: TransformNode, into: Matrix) {
  const { x, y, z } = node.rotation;
  Matrix.ComposeToRef(
    node.scaling,
    node.rotationQuaternion ??
      Quaternion.RotationYawPitchRollToRef(y, x, z, TURN),
    node.position,
    into,
  );
  return into;
}
function poseOf(
  mesh: Mesh,
  root: TransformNode,
  moves: (node: unknown) => boolean,
): Pose {
  const steps: Pose["steps"] = [];
  let fixed = Matrix.Identity();
  for (
    let node: TransformNode | null = mesh;
    node && node !== root;
    node = node.parent as TransformNode | null
  )
    if (moves(node)) {
      steps.push(fixed, node);
      fixed = Matrix.Identity();
    } else fixed = fixed.multiply(localOf(node, LOCAL));
  steps.push(fixed);
  return { steps, at: new Matrix(), shown: true };
}
function settle(pose: Pose) {
  pose.shown = true;
  Matrix.IdentityToRef(pose.at);
  for (const step of pose.steps) {
    if (step instanceof Matrix) {
      pose.at.multiplyToRef(step, pose.at);
      continue;
    }
    // Lamps are switched by their size.
    const { x, y, z } = step.scaling;
    if (Math.min(Math.abs(x), Math.abs(y), Math.abs(z)) < 1e-4) {
      pose.shown = false;
      return;
    }
    pose.at.multiplyToRef(localOf(step, LOCAL), pose.at);
  }
}

/** A part drawn with the triangles of another one, that far away from it. */
type Copy = { pose: Pose; shift: Matrix };

export function batchMachines(
  scene: Scene,
  root: TransformNode,
  machines: readonly Pick<MachineView, "meshes" | "moves">[],
) {
  const still = new Map<string, { like: Mesh; data: VertexData[] }>();
  const moving = new Map<string, { like: Mesh; copies: Copy[] }>();
  const poses: Pose[] = [];
  for (const { meshes, moves } of machines) {
    // Parts of one node move as one.
    const ofNode = new Map<unknown, Pose>();
    for (const mesh of meshes) {
      const pose = poseOf(mesh, root, moves);
      const looks = looksOf(mesh);
      if (pose.steps.length === 1) {
        const data = VertexData.ExtractFromMesh(mesh, true, true);
        data.transform(pose.steps[0] as Matrix);
        const group = still.get(looks) ?? { like: mesh, data: [] };
        still.set(looks, group);
        group.data.push(data);
      } else {
        const first = pose.steps[0] as Matrix;
        const node = first.isIdentity() ? pose.steps[1] : mesh;
        const known = ofNode.get(node) ?? pose;
        if (known === pose) {
          ofNode.set(node, pose);
          poses.push(pose);
        }
        const { key, corner } = shapeOf(mesh);
        const group = moving.get(key + looks) ?? { like: mesh, copies: [] };
        moving.set(key + looks, group);
        const from = shapeOf(group.like).corner;
        const [x, y, z] = corner.map((v, i) => v - from[i]!);
        group.copies.push({
          pose: known,
          shift: Matrix.Translation(x!, y!, z!),
        });
      }
      // Never drawn itself, only its outline.
      mesh.layerMask = 0;
    }
  }
  const make = (name: string, like: Mesh, data: VertexData) => {
    const mesh = new Mesh(name, scene);
    data.applyToMesh(mesh);
    mesh.sideOrientation = like.sideOrientation;
    mesh.material = like.material;
    mesh.isPickable = false;
    mesh.parent = root;
    return mesh;
  };
  const bodies = [...still.values()].map(({ like, data: [first, ...rest] }) =>
    make(
      "machine bodies",
      like,
      rest.length ? (first!.merge(rest) as VertexData) : first!,
    ),
  );
  const parts = [...moving.values()].map(({ like, copies }) => ({
    batch: new Batch(
      make("machine parts", like, VertexData.ExtractFromMesh(like, true, true)),
      copies.length,
      false,
    ),
    copies,
  }));
  return {
    meshes: [...bodies, ...parts.map(({ batch }) => batch.mesh)],
    /** Call it when the machines have taken their pose. Says how many meshes are drawn. */
    update() {
      for (const pose of poses) settle(pose);
      let drawn = bodies.length;
      for (const { batch, copies } of parts) {
        batch.reset();
        for (const { pose, shift } of copies)
          if (pose.shown) batch.put(shift.multiplyToRef(pose.at, LOCAL));
        batch.commit();
        if (batch.count) drawn++;
      }
      return drawn;
    },
    dispose() {
      for (const mesh of bodies) mesh.dispose();
      for (const { batch } of parts) batch.mesh.dispose();
    },
  };
}
