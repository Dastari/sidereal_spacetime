/** Draws the machines of one line together (#1402). What stands still becomes one mesh for
 * each material of the whole line. Parts that move, and lamps, are drawn together too: all of
 * one finish on the joints of one mesh, or one shape for all machines that have it,
 * whichever takes fewer draws. Each keeps its own place and its own pose.
 *
 * The meshes of the machines stay where they are, for picking and for the outline of one
 * machine, but no camera draws them. */
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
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

// Upgraded tools have many different shapes in the same few finishes. Bind
// each rigid piece to one transform so the GPU draws a finish in one pass.
// A small palette also works on devices without vertex texture fetch.
type JointGroup = { like: Mesh; data: VertexData[]; joints: Map<Pose, number> };
function bindPiece(group: JointGroup, data: VertexData, pose: Pose) {
  const index = group.joints.get(pose) ?? group.joints.size;
  group.joints.set(pose, index);
  const indices = new Float32Array((data.positions!.length / 3) * 4);
  const weights = new Float32Array(indices.length);
  for (let i = 0; i < indices.length; i += 4) {
    indices[i] = index;
    weights[i] = 1;
  }
  data.matricesIndices = indices;
  data.matricesWeights = weights;
  group.data.push(data);
}
/** Joints of one mesh; so many also fit without a texture for them. */
const JOINTS = 32,
  /** Copies of one shape share their triangles, joined pieces do not. */
  MOST_JOINED_VERTICES = 40_000;
const hidden = Matrix.Scaling(0, 0, 0);
type Reach = readonly [Vector3, Vector3];
/** All machines of a line, with room for what moves, in the frame of the line. */
function reachOf(
  root: TransformNode,
  machines: readonly { meshes: Mesh[] }[],
): Reach {
  const least = new Vector3(Infinity, Infinity, Infinity),
    most = least.negate(),
    toRoot = root.computeWorldMatrix(true).clone().invert(),
    corner = new Vector3();
  for (const { meshes } of machines)
    for (const mesh of meshes) {
      const at = mesh.computeWorldMatrix(true).multiply(toRoot);
      for (const v of mesh.getBoundingInfo().boundingBox.vectors) {
        Vector3.TransformCoordinatesToRef(v, at, corner);
        least.minimizeInPlace(corner);
        most.maximizeInPlace(corner);
      }
    }
  return [
    least.addInPlaceFromFloats(-1, -1, -1),
    most.addInPlaceFromFloats(1, 1, 1),
  ];
}
function animateGroup(mesh: Mesh, group: JointGroup, reach: Reach) {
  const skeleton = new Skeleton(
    mesh.name,
    String(mesh.uniqueId),
    mesh.getScene(),
  );
  const bones = Array.from(group.joints, ([pose, index]) => ({
    pose,
    bone: new Bone(String(index), skeleton),
  }));
  mesh.skeleton = skeleton;
  mesh.numBoneInfluencers = 1;
  mesh.setBoundingInfo(new BoundingInfo(...reach));
  return {
    mesh,
    update() {
      let shown = false;
      for (const { pose, bone } of bones) {
        shown ||= pose.shown;
        bone.getLocalMatrix().copyFrom(pose.shown ? pose.at : hidden);
        bone.markAsDirty();
      }
      mesh.setEnabled(shown);
      return shown;
    },
    dispose() {
      mesh.dispose();
      skeleton.dispose();
    },
  };
}

export function batchMachines(
  scene: Scene,
  root: TransformNode,
  machines: readonly (Pick<MachineView, "meshes" | "moves"> & {
    articulated?: boolean;
  })[],
) {
  const still = new Map<string, { like: Mesh; data: VertexData[] }>();
  const moving = new Map<string, { like: Mesh; copies: Copy[] }>();
  const poses: Pose[] = [];
  const byFinish = new Map<string, JointGroup>();
  const groups: JointGroup[] = [];
  const looseByFinish = new Map<
    string,
    { pieces: { mesh: Mesh; pose: Pose }[]; joined: boolean }
  >();
  for (const { meshes, moves, articulated } of machines) {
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
        const loose = looseByFinish.get(looks) ?? { pieces: [], joined: false };
        looseByFinish.set(looks, loose);
        loose.pieces.push({ mesh, pose: known });
        loose.joined ||= !!articulated;
      }
      // Never drawn itself, only its outline.
      mesh.layerMask = 0;
    }
  }
  // Moving pieces of one finish: once for each shape, or all together on joints,
  // whichever takes fewer draws.
  for (const [looks, { pieces, joined }] of looseByFinish) {
    const shapesHere = new Set(pieces.map(({ mesh }) => shapeOf(mesh).key)),
      posesHere = new Set(pieces.map(({ pose }) => pose)),
      vertices = pieces.reduce((n, { mesh }) => n + mesh.getTotalVertices(), 0);
    if (
      joined ||
      (vertices <= MOST_JOINED_VERTICES &&
        shapesHere.size > Math.ceil(posesHere.size / JOINTS))
    ) {
      let group: JointGroup | undefined;
      for (const { mesh, pose } of pieces) {
        if (
          !group ||
          (group.joints.size === JOINTS && !group.joints.has(pose))
        ) {
          group = { like: mesh, data: [], joints: new Map() };
          groups.push(group);
          byFinish.set(looks, group);
        }
        bindPiece(group, VertexData.ExtractFromMesh(mesh, true, true), pose);
      }
      continue;
    }
    for (const { mesh, pose } of pieces) {
      const { key, corner } = shapeOf(mesh);
      const group = moving.get(key + looks) ?? { like: mesh, copies: [] };
      moving.set(key + looks, group);
      const from = shapeOf(group.like).corner;
      const [x, y, z] = corner.map((v, i) => v - from[i]!);
      group.copies.push({ pose, shift: Matrix.Translation(x!, y!, z!) });
    }
  }
  // Nor is it in the list of the scene, which many steps walk in every frame.
  for (const { meshes } of machines)
    for (const mesh of meshes) scene.removeMesh(mesh);
  const make = (name: string, like: Mesh, data: VertexData) => {
    const mesh = new Mesh(name, scene);
    data.applyToMesh(mesh);
    mesh.sideOrientation = like.sideOrientation;
    mesh.material = like.material;
    mesh.isPickable = false;
    mesh.parent = root;
    return mesh;
  };
  // Small fixed fittings can use the same finish with one identity joint.
  // Keep large casings on the static path to avoid skinning the whole hall.
  const fixed: Pose = { at: Matrix.Identity(), steps: [], shown: true };
  for (const [looks, group] of byFinish) {
    const body = still.get(looks);
    if (!body || group.joints.size >= JOINTS) continue;
    const vertices = body.data.reduce((n, d) => n + d.positions!.length / 3, 0);
    if (vertices > 8192) continue;
    for (const data of body.data) bindPiece(group, data, fixed);
    still.delete(looks);
  }
  const bodies = [...still.values()].map(({ like, data: [first, ...rest] }) =>
    make(
      "machine bodies",
      like,
      rest.length ? (first!.merge(rest) as VertexData) : first!,
    ),
  );
  const reach = reachOf(root, machines);
  const joints = groups.map((group) => {
    const [first, ...rest] = group.data;
    const mesh = make(
      "machine joints",
      group.like,
      rest.length ? first!.merge(rest, true) : first!,
    );
    return animateGroup(mesh, group, reach);
  });
  const parts = [...moving.values()].map(({ like, copies }) => ({
    batch: new Batch(
      make("machine parts", like, VertexData.ExtractFromMesh(like, true, true)),
      copies.length,
      false,
    ),
    copies,
  }));
  return {
    meshes: [
      ...bodies,
      ...joints.map((group) => group.mesh),
      ...parts.map(({ batch }) => batch.mesh),
    ],
    /** Call it when the machines have taken their pose. Says how many meshes are drawn. */
    update() {
      for (const pose of poses) settle(pose);
      let drawn = bodies.length;
      for (const group of joints) if (group.update()) drawn++;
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
      for (const group of joints) group.dispose();
      for (const mesh of bodies) mesh.dispose();
      for (const { batch } of parts) batch.mesh.dispose();
    },
  };
}
