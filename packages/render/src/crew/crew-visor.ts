import type { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import type { VisorContract, VisorPose } from "@sidereal/content/eva-rating";

/** A visor started to move. `seconds` is the time the move takes from here, which is shorter when
 * a move is turned back half way. States shown without a move raise nothing. */
export type VisorEvent = { open: boolean; seconds: number };

/** Bones are the crew's joints, and any moving parts (`part.*`) of the gear itself. A declared visor
 * must be among them. */
export function acceptsBones(
  skeleton: Skeleton,
  joints: ReadonlyMap<string, TransformNode>,
  visor?: VisorContract,
) {
  const parts = new Set<string>();
  let shared = 0;
  for (const { name } of skeleton.bones)
    if (joints.has(name)) shared++;
    else if (name.startsWith("part.")) parts.add(name);
    else return false;
  return (
    shared === joints.size &&
    shared + parts.size === skeleton.bones.length &&
    (visor?.nodes ?? []).every((name) => parts.has(name))
  );
}

const AXES = [Vector3.Right(), Vector3.Up(), new Vector3(0, 0, 1)];
const track = (pose: VisorPose) => {
  const axis = Math.max(
    0,
    pose.rotateDeg.findIndex((v) => v !== 0),
  );
  return {
    axis: AXES[axis],
    turn: (pose.rotateDeg[axis] * Math.PI) / 180,
    shift: Vector3.FromArray(pose.translate as number[]),
  };
};

/**
 * The visor of one worn helmet. It runs a per-frame step only while it moves, can turn back half
 * way, and takes the same path in both directions.
 */
export function createVisorMotion(
  scene: Scene,
  skeleton: Skeleton,
  contract: VisorContract,
  options: { onFrame?: () => void; onSettled: () => void },
) {
  const parts = contract.nodes.map((name) => {
    // The bone keeps its own node, and follows the wearer's head through its parent bone.
    const bone = skeleton.bones.find((b) => b.name === name)!;
    const node = bone.getTransformNode()!;
    const turned = node.rotationQuaternion?.clone() ?? Quaternion.Identity();
    // The contract is in helmet space. Joints rest turned to it, each lane's in its own way.
    const toJoint = new Quaternion();
    bone.getAbsoluteInverseBindMatrix().decompose(undefined, toJoint);
    const local = (pose: VisorPose) => {
      const { axis, turn, shift } = track(pose);
      return {
        axis: axis.applyRotationQuaternion(toJoint),
        turn,
        shift: shift
          .applyRotationQuaternion(toJoint)
          .applyRotationQuaternion(turned),
      };
    };
    const open = local(contract.open[name]);
    const via = contract.via?.[name];
    return {
      node,
      rest: node.position.clone(),
      turned,
      at: contract.via?.at ?? 0,
      open,
      via: typeof via === "object" ? local(via) : undefined,
    };
  });
  /** 0 closed, 1 open. */
  let shown = 0;
  let target = 0;
  /** The first frame of a move shows its start: the time before it belongs to no move. */
  let started = false;
  let observer: ReturnType<typeof scene.onBeforeRenderObservable.add> | null =
    null;
  function pose() {
    const s = shown * shown * (3 - 2 * shown);
    for (const { node, rest, turned, at, open, via } of parts) {
      let turn = open.turn * s;
      let shift = open.shift.scale(s);
      if (via) {
        const first = s < at;
        const u = first ? s / at : (s - at) / (1 - at);
        turn = first ? via.turn * u : via.turn + (open.turn - via.turn) * u;
        shift = first
          ? via.shift.scale(u)
          : Vector3.Lerp(via.shift, open.shift, u);
      }
      node.rotationQuaternion = turned.multiply(
        Quaternion.RotationAxis(open.axis, turn),
      );
      rest.addToRef(shift, node.position);
    }
  }
  function stop() {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    observer = null;
  }
  function step() {
    const ms = started ? scene.getEngine().getDeltaTime() : 0;
    const dt = ms / 1000 / contract.seconds;
    started = true;
    shown =
      target > shown
        ? Math.min(target, shown + dt)
        : Math.max(target, shown - dt);
    pose();
    options.onFrame?.();
    if (shown === target) {
      stop();
      options.onSettled();
    }
  }
  return {
    /** Whether any of the face can be seen: open, or on the way. */
    get faceShown() {
      return target > 0 || shown > 0;
    },
    /** Returns the seconds the move takes, or 0 when it is shown at once. */
    set(open: boolean, instant: boolean) {
      target = open ? 1 : 0;
      if (instant || shown === target) {
        stop();
        shown = target;
        pose();
        return 0;
      }
      if (!observer) {
        started = false;
        observer = scene.onBeforeRenderObservable.add(step);
      }
      return Math.abs(target - shown) * contract.seconds;
    },
    dispose: stop,
  };
}

/** The room behind an open visor, in helmet voxels: hair and beard stay inside the shell and over
 * the chin seal. -Z is forward. */
const OPENING = { x: 8.6, bottom: 43, top: 51.4, front: -8.6 };
/** The openings sit high: behind them the eyes would lie on the chin seal and the mouth below it.
 * So the head stands this much higher inside the shell, helmet voxels. */
const RAISE = 3;

/**
 * Trim hair or a beard to the opening of a helmet. The styles are built of closed blocks, so moving
 * each corner to the nearest side of the opening gives the same block cut off there. Blocks that lie
 * wholly outside become flat and are dropped.
 */
export function fitBehindVisor(meshes: readonly AbstractMesh[]) {
  for (const mesh of meshes) {
    if (!(mesh instanceof Mesh)) continue;
    const source = mesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = mesh.getIndices();
    if (!source || !indices) continue;
    const n = source.length / 3;
    // Faces of one block share corner positions, not vertices.
    const block = Array.from({ length: n }, (_, i) => i);
    const root = (i: number) => {
      while (block[i] !== i) i = block[i] = block[block[i]];
      return i;
    };
    const corners = new Map<string, number>();
    for (let i = 0; i < n; i++) {
      const key = [0, 1, 2]
        .map((c) => Math.round(source[3 * i + c] * 8192))
        .join();
      const same = corners.get(key);
      if (same === undefined) corners.set(key, i);
      else block[root(i)] = root(same);
    }
    for (let i = 0; i < indices.length; i += 3)
      for (const j of [indices[i + 1], indices[i + 2]])
        block[root(j)] = root(indices[i]);

    const points = Float32Array.from(source);
    const size = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const [x, y, z] = [0, 1, 2].map((c) => source[3 * i + c] * 32);
      const cut = [
        Math.max(-OPENING.x, Math.min(OPENING.x, x)),
        Math.max(OPENING.bottom, Math.min(OPENING.top, y + RAISE)),
        Math.max(OPENING.front, z),
      ];
      const b = root(i);
      const box = size.get(b) ?? [
        ...[Infinity, Infinity, Infinity],
        ...[-Infinity, -Infinity, -Infinity],
      ];
      cut.forEach((v, c) => {
        points[3 * i + c] = v / 32;
        box[c] = Math.min(box[c], v);
        box[c + 3] = Math.max(box[c + 3], v);
      });
      size.set(b, box);
    }
    const flat = new Set(
      [...size]
        .filter(([, b]) => [0, 1, 2].some((c) => b[c + 3] - b[c] < 0.05))
        .map(([b]) => b),
    );
    mesh.makeGeometryUnique();
    mesh.setVerticesData(VertexBuffer.PositionKind, points);
    const kept: number[] = [];
    for (let i = 0; i < indices.length; i += 3)
      if (!flat.has(root(indices[i])))
        kept.push(indices[i], indices[i + 1], indices[i + 2]);
    if (kept.length) mesh.setIndices(kept);
    else mesh.setEnabled(false);
  }
}

type Attributes = { kind: string; stride: number; data: number[] }[];

/** The triangles of a geometry above a height, with new corners along the cut, and that much
 * higher. Its top stays where it was, inside the shell. */
function geometryAbove(source: Geometry, height: number, raise: number) {
  const kinds: Attributes = source.getVerticesDataKinds().map((kind) => ({
    kind,
    stride: source.getVertexBuffer(kind)!.getSize(),
    data: Array.from(source.getVerticesData(kind)!),
  }));
  const heights = kinds.find((k) => k.kind === VertexBuffer.PositionKind)!;
  const y = (i: number) => heights.data[3 * i + 1];
  let count = heights.data.length / 3;
  const between = (inside: number, outside: number) => {
    const t = (height - y(inside)) / (y(outside) - y(inside));
    for (const { kind, stride, data } of kinds) {
      // The head hangs on one bone, so the skin of either corner is right.
      const skin = kind.startsWith("matrices");
      for (let c = 0; c < stride; c++) {
        const a = data[inside * stride + c];
        data.push(skin ? a : a + t * (data[outside * stride + c] - a));
      }
    }
    return count++;
  };
  const indices = source.getIndices()!;
  const kept: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const corners = [indices[i], indices[i + 1], indices[i + 2]];
    const shape = corners.flatMap((a, c) => {
      const b = corners[(c + 1) % 3];
      const [above, next] = [y(a) >= height, y(b) >= height];
      return [
        ...(above ? [a] : []),
        ...(above === next ? [] : [above ? between(a, b) : between(b, a)]),
      ];
    });
    for (let c = 2; c < shape.length; c++)
      kept.push(shape[0], shape[c - 1], shape[c]);
  }
  let top = -Infinity;
  for (let i = 1; i < heights.data.length; i += 3)
    top = Math.max(top, heights.data[i]);
  for (let i = 1; i < heights.data.length; i += 3)
    heights.data[i] = Math.min(top, heights.data[i] + raise);
  const cut = new Geometry(`${source.id}-above-seal`, source.getScene());
  for (const { kind, stride, data } of kinds)
    cut.setVerticesData(kind, new Float32Array(data), false, stride);
  cut.setIndices(kept);
  return cut;
}

const cuts = new WeakMap<Geometry, Geometry>();

/**
 * Behind an open visor the head ends at the chin seal, or the jaw shows below the shell. Wearers of
 * one body share the cut geometry; `cut(false)` gives every mesh its own geometry back.
 */
export function createHeadCut(meshes: readonly AbstractMesh[]) {
  const heads = meshes.flatMap((mesh) =>
    mesh instanceof Mesh && mesh.geometry && /^GEO-crew-head/.test(mesh.name)
      ? [{ mesh, whole: mesh.geometry }]
      : [],
  );
  let on = false;
  return (next: boolean) => {
    if (next === on) return;
    on = next;
    for (const { mesh, whole } of heads) {
      let geometry = whole;
      if (on) {
        const known = cuts.get(whole);
        geometry =
          known && !known.isDisposed()
            ? known
            : geometryAbove(whole, (OPENING.bottom - RAISE) / 32, RAISE / 32);
        cuts.set(whole, geometry);
      }
      const previous = mesh.geometry;
      geometry.applyToMesh(mesh);
      mesh.releaseSubMeshes();
      new SubMesh(
        0,
        0,
        geometry.getTotalVertices(),
        0,
        geometry.getTotalIndices(),
        mesh,
      );
      if (!on && previous && previous !== whole && !previous.meshes.length)
        previous.dispose();
    }
  };
}
