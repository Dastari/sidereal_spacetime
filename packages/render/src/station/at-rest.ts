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
  matId: number;
  parent: Node | null;
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  qw: number;
  sx: number;
  sy: number;
  sz: number;
  since: number;
  frame: number;
}
interface Ancestor {
  parent: Node | null;
  px: number;
  py: number;
  pz: number;
  rx: number;
  ry: number;
  rz: number;
  qw: number;
  sx: number;
  sy: number;
  sz: number;
  frame: number;
  ok: boolean;
  changedFrame: number;
}
interface Joined {
  members: readonly AbstractMesh[];
  meshes: Mesh[];
}

function sameIds(rest: readonly AbstractMesh[], prev: readonly number[]) {
  if (rest.length !== prev.length) return false;
  for (let i = 0; i < rest.length; i++)
    if (rest[i]!.uniqueId !== prev[i]) return false;
  return true;
}

export function createAtRest(
  name: string,
  owner: TransformNode,
  asInstance = false,
) {
  const scene = owner.getScene(),
    seen = new Map<AbstractMesh, Seen>(),
    ancestors = new Map<Node, Ancestor>(),
    rest: AbstractMesh[] = [],
    wantedIds: number[] = [];
  let frame = 0,
    /** What is drawn together now, and with which layers each part is drawn on its own. */
    shown: Joined | undefined,
    layers = new Map<AbstractMesh, number>(),
    /** The next one, while it is made. */
    next:
      | (Joined & { step?: Generator<undefined, void>; ready: boolean })
      | undefined,
    /** Since when the resting set is the same, and whether there is nothing left to do. */
    wantedSince = 0,
    settled = true;
  /** Checks an ancestor node once per update frame: enabled, reaches `owner`, and unchanged pose. */
  function checkAncestor(node: Node | null): Ancestor | null {
    if (!node || node === owner) return null;
    let entry = ancestors.get(node);
    if (entry && entry.frame === frame) return entry;
    if (!node.isEnabled(false)) {
      if (entry) {
        entry.frame = frame;
        entry.ok = false;
        entry.changedFrame = frame;
      }
      return null;
    }
    const parent = node.parent;
    let parentChanged = false;
    if (parent !== owner) {
      const pEntry = checkAncestor(parent);
      if (!pEntry || !pEntry.ok) {
        if (entry) {
          entry.frame = frame;
          entry.ok = false;
          entry.changedFrame = frame;
        }
        return null;
      }
      parentChanged = pEntry.changedFrame === frame;
    }
    const t = node as TransformNode,
      pos = t.position,
      q = t.rotationQuaternion,
      turn = q ?? t.rotation,
      qw = q ? q.w : 0,
      scl = t.scaling;
    if (!entry) {
      entry = {
        parent,
        px: pos.x,
        py: pos.y,
        pz: pos.z,
        rx: turn.x,
        ry: turn.y,
        rz: turn.z,
        qw,
        sx: scl.x,
        sy: scl.y,
        sz: scl.z,
        frame,
        ok: true,
        changedFrame: frame,
      };
      ancestors.set(node, entry);
      return entry;
    }
    const moved =
      !entry.ok ||
      parentChanged ||
      entry.parent !== parent ||
      entry.px !== pos.x ||
      entry.py !== pos.y ||
      entry.pz !== pos.z ||
      entry.rx !== turn.x ||
      entry.ry !== turn.y ||
      entry.rz !== turn.z ||
      entry.qw !== qw ||
      entry.sx !== scl.x ||
      entry.sy !== scl.y ||
      entry.sz !== scl.z;
    entry.frame = frame;
    entry.ok = true;
    if (moved) {
      entry.parent = parent;
      entry.px = pos.x;
      entry.py = pos.y;
      entry.pz = pos.z;
      entry.rx = turn.x;
      entry.ry = turn.y;
      entry.rz = turn.z;
      entry.qw = qw;
      entry.sx = scl.x;
      entry.sy = scl.y;
      entry.sz = scl.z;
      entry.changedFrame = frame;
    }
    return entry;
  }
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
      frame++;
      rest.length = 0;
      let left = shown?.members.length ?? 0,
        visited = 0;
      for (const mesh of parts) {
        if (
          mesh.isDisposed() ||
          !mesh.isVisible ||
          mesh.visibility !== 1 ||
          !mesh.isEnabled(false)
        )
          continue;
        const parent = mesh.parent;
        let ancestorChanged = false;
        if (parent !== owner) {
          const pEntry = checkAncestor(parent);
          if (!pEntry || !pEntry.ok) continue;
          ancestorChanged = pEntry.changedFrame === frame;
        }
        const matId = mesh.material?.uniqueId ?? -1,
          pos = mesh.position,
          q = mesh.rotationQuaternion,
          turn = q ?? mesh.rotation,
          qw = q ? q.w : 0,
          scl = mesh.scaling;
        let known = seen.get(mesh);
        if (!known) {
          known = {
            matId,
            parent,
            px: pos.x,
            py: pos.y,
            pz: pos.z,
            rx: turn.x,
            ry: turn.y,
            rz: turn.z,
            qw,
            sx: scl.x,
            sy: scl.y,
            sz: scl.z,
            since: now,
            frame,
          };
          seen.set(mesh, known);
        } else {
          const moved =
            ancestorChanged ||
            known.matId !== matId ||
            known.parent !== parent ||
            known.px !== pos.x ||
            known.py !== pos.y ||
            known.pz !== pos.z ||
            known.rx !== turn.x ||
            known.ry !== turn.y ||
            known.rz !== turn.z ||
            known.qw !== qw ||
            known.sx !== scl.x ||
            known.sy !== scl.y ||
            known.sz !== scl.z;
          known.frame = frame;
          if (moved) {
            known.matId = matId;
            known.parent = parent;
            known.px = pos.x;
            known.py = pos.y;
            known.pz = pos.z;
            known.rx = turn.x;
            known.ry = turn.y;
            known.rz = turn.z;
            known.qw = qw;
            known.sx = scl.x;
            known.sy = scl.y;
            known.sz = scl.z;
            known.since = now;
          }
        }
        visited++;
        if (now - known.since < REST_MS) continue;
        rest.push(mesh);
        if (layers.has(mesh)) left--;
      }
      if (seen.size > visited) {
        for (const [mesh, entry] of seen)
          if (entry.frame !== frame) seen.delete(mesh);
        for (const [node, entry] of ancestors)
          if (entry.frame !== frame) ancestors.delete(node);
      }
      if (shown && left) {
        apart();
        changed = true;
      }
      if (!sameIds(rest, wantedIds)) {
        wantedIds.length = rest.length;
        for (let i = 0; i < rest.length; i++) wantedIds[i] = rest[i]!.uniqueId;
        wantedSince = now;
        settled = rest.length === 0;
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
      ancestors.clear();
      rest.length = 0;
      wantedIds.length = 0;
    },
  };
}
export type AtRest = ReturnType<typeof createAtRest>;
