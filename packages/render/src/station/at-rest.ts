/**
 * The docks and the guns of a station are made of parts that can move, and each kind of part costs
 * a draw. Hardly ever does one of them move. So what has stood still for a while is drawn together,
 * one draw for each material, and the moment a part moves, goes or comes, all are themselves again
 * until the rest has settled (#766). The picture is the same: nothing is left out or made coarser.
 */
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Node } from "@babylonjs/core/node";
import { hasPackedLight } from "../compact-geometry";
import { hidesShip, opensForPlayer } from "../see-player";
import { prepareDrawsAhead } from "../webgpu-pipeline-prewarm";
import { joinedMesh, sourceOf } from "./joined";

/** So long nothing moves before it is joined (ms). */
export const REST_MS = 1000;
/** Time for joining in one picture (ms). */
const SLICE_MS = 1;
/** Larger ones stay apart, to save memory. */
const MAX_POINTS = 131_072;

interface Seen {
  /** Where it and all above it are, below the owner. */
  pose: number[];
  since: number;
}
interface Joined {
  members: readonly AbstractMesh[];
  meshes: Mesh[];
}

/** Writes where a mesh is, or says that it is not drawn. */
function poseOf(mesh: AbstractMesh, owner: TransformNode, to: number[]) {
  to.length = 0;
  if (mesh.isDisposed() || !mesh.isVisible || mesh.visibility !== 1)
    return false;
  to.push(mesh.material?.uniqueId ?? -1);
  let node: Node | null = mesh;
  for (; node && node !== owner; node = node.parent) {
    if (!node.isEnabled(false)) return false;
    const { position, rotation, rotationQuaternion, scaling } =
        node as TransformNode,
      turn = rotationQuaternion ?? rotation;
    to.push(node.uniqueId, position.x, position.y, position.z);
    to.push(turn.x, turn.y, turn.z, rotationQuaternion?.w ?? 0);
    to.push(scaling.x, scaling.y, scaling.z);
  }
  return !!node;
}
const same = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((v, i) => v === b[i]);

export function createAtRest(
  name: string,
  owner: TransformNode,
  asInstance = false,
) {
  const scene = owner.getScene();
  let seen = new Map<AbstractMesh, Seen>(),
    spare: number[] = [],
    /** What is drawn together now, and with which layers each part is drawn on its own. */
    shown: Joined | undefined,
    layers = new Map<AbstractMesh, number>(),
    /** The next one, while it is made. */
    next:
      | (Joined & { step?: Generator<undefined, void>; ready: boolean })
      | undefined,
    /** The parts that rest, since when they are the same, and whether there is nothing left to do. */
    wanted = "",
    wantedSince = 0,
    settled = true;
  const layersOf = (mesh: AbstractMesh) => layers.get(mesh) ?? mesh.layerMask;
  /** Parts with the same key look the same way out of the same material. */
  const kindOf = (mesh: AbstractMesh) => {
    const source = sourceOf(mesh),
      { material } = mesh;
    // Glass is sorted part by part.
    if (!material || material.needAlphaBlendingForMesh(mesh)) return;
    return [
      material.uniqueId,
      source.sideOrientation,
      source.hasVertexAlpha,
      hasPackedLight(source),
      mesh.receiveShadows,
      layersOf(mesh),
      // What a copy looks like is asked of its source.
      hidesShip(source),
      opensForPlayer(source),
      ...source.getVerticesDataKinds().sort(),
    ].join();
  };
  function apart() {
    for (const [mesh, layerMask] of layers) mesh.layerMask = layerMask;
    layers = new Map();
    for (const mesh of shown?.meshes ?? []) mesh.dispose();
    shown = undefined;
  }
  function cancel() {
    for (const mesh of next?.meshes ?? []) mesh.dispose();
    next = undefined;
  }
  function* join(groups: readonly AbstractMesh[][], into: Mesh[]) {
    for (const group of groups) {
      const joined = yield* joinedMesh(`${name}:joined`, group, owner);
      if (!joined) continue;
      const [first] = group,
        source = sourceOf(first!);
      joined.setEnabled(false);
      joined.parent = owner;
      joined.material = first!.material;
      joined.sideOrientation = source.sideOrientation;
      joined.hasVertexAlpha = source.hasVertexAlpha;
      joined.receiveShadows = first!.receiveShadows;
      joined.layerMask = layersOf(first!);
      joined.metadata = {
        ...first!.metadata,
        seePlayer: opensForPlayer(source),
        seeShip: hidesShip(source),
      };
      // The separate guns already use the instanced program. Keep that
      // program when they stop moving, with one copy of the joined geometry.
      // The source owns its copy so cancellation and motion remove both.
      if (asInstance) {
        joined.isVisible = false;
        const copy = joined.createInstance(joined.name + ":copy");
        copy.parent = joined;
        copy.layerMask = joined.layerMask;
        copy.metadata = joined.metadata;
        copy.isPickable = false;
      }
      into.push(joined);
      yield;
    }
  }
  /** Groups worth a joined mesh: each saves at least one draw. */
  function groupsOf(rest: readonly AbstractMesh[]) {
    const kinds = new Map<string, AbstractMesh[]>();
    for (const mesh of rest) {
      const kind = kindOf(mesh);
      if (kind === undefined) continue;
      const group = kinds.get(kind);
      if (group) group.push(mesh);
      else kinds.set(kind, [mesh]);
    }
    return [...kinds.values()].filter(
      (group) =>
        new Set(group.map(sourceOf)).size > 1 &&
        group.reduce((n, mesh) => n + mesh.getTotalVertices(), 0) <= MAX_POINTS,
    );
  }
  return {
    /** `parts`: all that could rest, each picture. True when draws were added or removed. */
    update(parts: Iterable<AbstractMesh>, now = performance.now()): boolean {
      let changed = false;
      const before = seen,
        rest: AbstractMesh[] = [];
      let left = shown?.members.length ?? 0;
      seen = new Map();
      for (const mesh of parts) {
        if (!poseOf(mesh, owner, spare)) continue;
        let known = before.get(mesh);
        if (!known) known = { pose: [...spare], since: now };
        else if (!same(known.pose, spare)) {
          [known.pose, spare] = [spare, known.pose];
          known.since = now;
        }
        seen.set(mesh, known);
        if (now - known.since < REST_MS) continue;
        rest.push(mesh);
        if (layers.has(mesh)) left--;
      }
      if (shown && left) {
        apart();
        changed = true;
      }
      const key = rest.map(({ uniqueId }) => uniqueId).join();
      if (key !== wanted) {
        wanted = key;
        wantedSince = now;
        settled = !key;
        cancel();
      }
      if (settled) return changed;
      if (!next) {
        // Parts come to rest one after the other: wait for the last one.
        if (now - wantedSince < REST_MS) return changed;
        const groups = groupsOf(rest),
          members = groups.flat(),
          meshes: Mesh[] = [];
        // Also when all of them are drawn together already, with nothing else.
        if (
          members.length === layers.size &&
          members.every((m) => layers.has(m))
        ) {
          settled = true;
          return changed;
        }
        next = {
          members,
          meshes,
          step: join(groups, meshes),
          ready: false,
        };
      }
      const making = next;
      if (making.step) {
        const until = performance.now() + SLICE_MS;
        do {
          if (!making.step.next().done) continue;
          making.step = undefined;
          // Copies have a shader of their own, so this may be the first draw without one. Until then
          // they are drawn one by one, so it can wait for a calm moment.
          void prepareDrawsAhead(
            scene,
            making.meshes,
            () => next === making,
            "scene",
            "background",
          ).then(() => (making.ready = true));
          break;
        } while (performance.now() < until);
      }
      // Never a picture without them: a slow graphics card may still build the shader.
      if (!making.ready || !making.meshes.every((mesh) => mesh.isReady(true)))
        return changed;
      next = undefined;
      settled = true;
      apart();
      shown = making;
      for (const mesh of making.members) {
        layers.set(mesh, mesh.layerMask);
        mesh.layerMask = 0;
      }
      for (const mesh of making.meshes) mesh.setEnabled(true);
      return true;
    },
    dispose() {
      cancel();
      apart();
      seen.clear();
    },
  };
}
export type AtRest = ReturnType<typeof createAtRest>;
