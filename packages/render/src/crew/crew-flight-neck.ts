import type { Bone } from "@babylonjs/core/Bones/bone";
import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { stepUntil } from "../steps";
import { packOf } from "./crew-sling";

/**
 * In free flight the clips hold the body flat and tilt the head back about 70
 * degrees, which puts any helmet inside the pack. The head goes back only as
 * far as the shapes that are worn allow.
 */

const VOX = 1 / 32;
const HAIR = /(?:^|-)(?:hair|groom)\./;
/** Ways out of a pack for the head: forward, up, and halfway. */
const WAYS = [0, Math.PI / 4, Math.PI / 2].map((a) => [
  Math.cos(a),
  Math.sin(a),
]);
const WIDE = 56,
  TALL = 128;
/** How the clips share the tilt between the neck and the head, radians. */
const FULL = [0.53, 0.7];
/** Steps in which the tilt is searched, and how far gear may touch, voxels. */
const STEPS = 24,
  TOUCH = 0.6;
/** Of a picture, for that search. */
const SEARCH_MS = 2;

type Triangles = Float32Array;
type Shapes = { head: Triangles; pack: Triangles };

/** What moves with the head, and the pack on the chest, in the rest pose. */
export function headAndPack(meshes: readonly AbstractMesh[]): Shapes {
  const head: number[] = [],
    pack: number[] = [];
  for (const mesh of meshes) {
    const bones = mesh.isEnabled() ? mesh.skeleton?.bones : undefined;
    // Hair gives way. Parts that are not drawn do not count.
    if (!bones || HAIR.test(mesh.name)) continue;
    const at = mesh.getVerticesData(VertexBuffer.PositionKind),
      index = mesh.getVerticesData(VertexBuffer.MatricesIndicesKind),
      weight = mesh.getVerticesData(VertexBuffer.MatricesWeightsKind),
      corners = mesh.getIndices();
    if (!at || !index || !weight || !corners) continue;
    const packed = !!packOf(mesh.name);
    const onHead = bones.map((bone) => {
      let b: Bone | null = bone;
      while (b && b.name !== "head") b = b.getParent();
      return !!b;
    });
    for (let i = 0; i < corners.length; i += 3) {
      const v = corners[i];
      if (
        !packed &&
        ![0, 1, 2, 3].some(
          (k) => weight[v * 4 + k] > 0.5 && onHead[index[v * 4 + k]],
        )
      )
        continue;
      for (let c = i; c < i + 3; c++)
        for (let k = 0; k < 3; k++)
          (packed ? pack : head).push(at[corners[c] * 3 + k]);
    }
  }
  return { head: Float32Array.from(head), pack: Float32Array.from(pack) };
}

/** Along each line in this direction, the last point of a shape, or its first. */
function reach(
  shape: Triangles,
  pose: Matrix,
  [ahead, up]: number[],
  last: boolean,
) {
  const none = last ? -Infinity : Infinity;
  const map = new Float32Array(WIDE * TALL).fill(none);
  const p = new Vector3(),
    q = new Float64Array(9);
  for (let i = 0; i < shape.length; i += 9) {
    for (let k = 0; k < 9; k += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        shape[i + k],
        shape[i + k + 1],
        shape[i + k + 2],
        pose,
        p,
      );
      q[k] = p.x / VOX + WIDE / 2;
      q[k + 1] = (p.y * ahead + p.z * up) / VOX + TALL / 2;
      q[k + 2] = (p.y * up - p.z * ahead) / VOX;
    }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = q;
    const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-9) continue;
    const y1 = Math.min(TALL - 1, Math.max(ay, by, cy)),
      x1 = Math.min(WIDE - 1, Math.max(ax, bx, cx));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= y1; y++)
      for (
        let x = Math.max(0, Math.floor(Math.min(ax, bx, cx)));
        x <= x1;
        x++
      ) {
        // Off the voxel lattice, so no line runs along an edge.
        const dx = x + 0.47 - ax,
          dy = y + 0.47 - ay;
        const u = (dx * (cy - ay) - (cx - ax) * dy) / area,
          v = ((bx - ax) * dy - dx * (by - ay)) / area;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const z = az + u * (bz - az) + v * (cz - az),
          at = y * WIDE + x;
        map[at] = last ? Math.max(map[at], z) : Math.min(map[at], z);
      }
  }
  return map;
}

/** How deep the head is in the pack for a pose of the head over the chest: the
 * shortest way out in voxels, below 0 where there is air between them. */
export function headInPack({ head, pack }: Shapes) {
  const still = Matrix.Identity();
  const behind = WAYS.map((way) => reach(pack, still, way, true));
  return (pose: Matrix) => {
    let least = Infinity;
    WAYS.forEach((way, i) => {
      let most = -Infinity;
      reach(head, pose, way, false).forEach((z, at) => {
        most = Math.max(most, behind[i][at] - z);
      });
      least = Math.min(least, most);
    });
    return least;
  };
}

export function createFlightNeck(
  joints: ReadonlyMap<string, TransformNode>,
  skeleton: Skeleton,
  meshes: () => readonly AbstractMesh[],
) {
  const chest = joints.get("chest");
  const chain = ["neck", "head"].map((name) => joints.get(name));
  const [neck, head] = chain;
  if (!chest || !neck?.rotationQuaternion || !head?.rotationQuaternion) return;
  const nodes = [neck, head].map((joint, i) => ({
    joint,
    full: Quaternion.RotationAxis(Vector3.Right(), -FULL[i]).multiply(
      joint.rotationQuaternion!,
    ),
    rest: joint.rotationQuaternion!.clone(),
    shown: new Quaternion(),
    sampled: undefined as Quaternion | undefined,
  }));
  const bind = (name: string) =>
    skeleton.bones
      .find((bone) => bone.name === name)!
      .getAbsoluteInverseBindMatrix();
  /** From the rest pose to where the head is now, seen from the chest. */
  const pose = () => {
    const from = bind("chest").multiply(chest.computeWorldMatrix(true));
    neck.computeWorldMatrix(true);
    return bind("head")
      .multiply(head.computeWorldMatrix(true))
      .multiply(from.invert());
  };
  const ahead = new Vector3(0, 0, -1);
  /** How far back the head is tilted, radians. */
  const tilt = (m: Matrix) => {
    const to = Vector3.TransformNormal(ahead, m);
    return Math.atan2(to.y, -to.z);
  };
  const show = (share: number, towards: "full" | "sampled") => {
    for (const node of nodes)
      node.joint.rotationQuaternion = Quaternion.SlerpToRef(
        node.rest,
        node[towards]!,
        share,
        node.shown,
      );
  };
  let most: number | undefined,
    /** Radians that are known to be free while the search goes on. */
    free = 0,
    search: Generator<void, void> | undefined;
  /** Finds how far back the head can go, a small part in each picture. */
  function* measure(): Generator<void, void> {
    free = 0;
    const shapes = headAndPack(meshes());
    yield;
    if (shapes.pack.length && shapes.head.length) {
      const depth = headInPack(shapes);
      yield;
      show(0, "full");
      // Some gear already touches in the rest pose.
      const allowed = Math.max(0, depth(pose())) + TOUCH;
      for (let i = 1; i <= STEPS; i++) {
        yield;
        show(i / STEPS, "full");
        const at = pose();
        if (depth(at) > allowed) {
          most = free;
          return;
        }
        free = tilt(at);
      }
    }
    most = Infinity;
  }
  return {
    /** Something else is worn: measure again before the next flight. */
    forget() {
      most = search = undefined;
      free = 0;
    },
    restore() {
      for (const node of nodes) {
        if (node.sampled && node.joint.rotationQuaternion === node.shown)
          node.joint.rotationQuaternion = node.sampled;
        node.sampled = undefined;
      }
    },
    update(flying: boolean) {
      if (!flying) return;
      const wanted = tilt(pose());
      if (wanted <= 0 || (most !== undefined && wanted <= most)) return;
      for (const node of nodes) node.sampled = node.joint.rotationQuaternion!;
      if (most === undefined) {
        search ??= measure();
        if (stepUntil(search, performance.now() + SEARCH_MS))
          search = undefined;
      }
      // As far as is known to be free by now: the head goes back while it is measured.
      show(Math.min(1, (most ?? free) / wanted), "sampled");
    },
  };
}
