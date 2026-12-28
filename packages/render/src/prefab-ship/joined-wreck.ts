/**
 * The torn guns, fans and dishes of another player's wreck in one drawing for each paint. On a whole ship each
 * of them turns on its own. On a wreck they stand still, each leaning its own way, and still took a drawing
 * each: twenty for a ship of medium size.
 *
 * It only looks at what is in the picture: when one of them goes, or the ship shows another version of itself,
 * they are single again, and are put together anew when they rest.
 */
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3, type Matrix } from "@babylonjs/core/Maths/math.vector";
import { canAppear, shareOf } from "../appear-fade";
import { moldedLightRig } from "../molded-plastic";
import { A_STEP } from "./cut-piece";

/** The hull itself stays as it is: it is one drawing already, and shared by all wrecks of its design. */
const MOST_CORNERS = 4000;
interface Group {
  members: readonly InstancedMesh[];
  source: Mesh;
  copy: InstancedMesh;
  ready: boolean;
  on: boolean;
}

const shown = (part: InstancedMesh) =>
  !part.isDisposed() &&
  part.layerMask !== 0 &&
  !!(part.parent as AbstractMesh | null)?.isVisible &&
  part.isEnabled();
/** What each corner has. A mesh that was drawn as copies also holds the places of the copies. */
const cornerKinds = (mesh: Mesh) =>
  mesh
    .getVerticesDataKinds()
    .filter((kind) => !mesh.getVertexBuffer(kind)!.getIsInstanced())
    .sort();
/** Only what the same shader draws in the same way can be one mesh. */
const lookOf = (part: InstancedMesh) => {
  const { sourceMesh: from, layerMask } = part,
    { material } = from;
  return JSON.stringify([
    material!.metadata?.sameAs ?? material!.uniqueId,
    ...[layerMask, from.sideOrientation],
    ...[from.hasVertexAlpha, from.receiveShadows],
    ...cornerKinds(from).map((kind) => [
      kind,
      from.getVertexBuffer(kind)!.getSize(),
    ]),
  ]);
};
/** Where it stands on its ship now, also when the ship has moved since the last picture. */
function placeOn(root: TransformNode, part: TransformNode) {
  const chain: TransformNode[] = [];
  for (
    let node: TransformNode | null = part;
    node && node !== root;
    node = node.parent as TransformNode | null
  )
    chain.unshift(node);
  const toShip = root.computeWorldMatrix(true).clone().invert();
  for (const node of chain) node.computeWorldMatrix(true);
  return part.getWorldMatrix().multiply(toShip);
}

export function createJoinedWreck(
  root: TransformNode,
  /** The torn copies of the ship, and what it has to leave alone. */
  parts: () => readonly InstancedMesh[],
  ours: WeakSet<AbstractMesh>,
) {
  const scene = root.getScene(),
    groups = new Set<Group>(),
    groupOf = new WeakMap<InstancedMesh, Group>();
  let look = true,
    work: Generator<void, void> | undefined;
  function drop(group: Group) {
    groups.delete(group);
    for (const part of group.members) groupOf.delete(part);
    group.on = false;
    if (!group.copy.isDisposed()) group.copy.dispose();
    look = true;
  }
  function* join(members: readonly InstancedMesh[]): Generator<void, void> {
    // All at once: the ship flies on while the rest is done.
    const places: Matrix[] = members.map((part) => placeOn(root, part)),
      { sourceMesh: like } = members[0]!,
      starts: number[] = [];
    let corners = 0;
    for (const { sourceMesh } of members) {
      starts.push(corners);
      corners += sourceMesh.getTotalVertices();
    }
    const made = canAppear(new Mesh("wreck-parts:torn", scene));
    ours.add(made);
    made.isVisible = made.isPickable = false;
    let copy: InstancedMesh | undefined;
    try {
      const at = new Vector3();
      for (const kind of cornerKinds(like)) {
        const size = like.getVertexBuffer(kind)!.getSize(),
          all = new Float32Array(corners * size),
          point = kind === VertexBuffer.PositionKind,
          way =
            kind === VertexBuffer.NormalKind ||
            kind === VertexBuffer.TangentKind;
        for (const [n, { sourceMesh }] of members.entries()) {
          const values = sourceMesh.getVerticesData(kind);
          // Not again in each picture.
          if (!values) return void (look = false);
          const start = starts[n]! * size,
            count = sourceMesh.getTotalVertices() * size;
          for (let i = 0; i < count; i++) all[start + i] = values[i]!;
          yield;
          if (!point && !way) continue;
          for (let i = 0; i < count; i += size) {
            if (i && i % (size * A_STEP) === 0) yield;
            const o = start + i,
              [x, y, z] = [all[o]!, all[o + 1]!, all[o + 2]!] as const;
            if (point)
              Vector3.TransformCoordinatesFromFloatsToRef(
                ...([x, y, z, places[n]!, at] as const),
              );
            else {
              Vector3.TransformNormalFromFloatsToRef(
                ...([x, y, z, places[n]!, at] as const),
              );
              at.normalize();
            }
            at.toArray(all, o);
          }
        }
        made.setVerticesData(kind, all, false, size);
        yield;
      }
      const triangles: number[] = [];
      for (const [n, { sourceMesh }] of members.entries()) {
        const indices = sourceMesh.getIndices();
        if (!indices) return void (look = false);
        // A mirrored part is turned inside out by its own frame, which it has no more.
        const [b, c] = places[n]!.determinant() < 0 ? [2, 1] : [1, 2];
        for (let i = 0; i < indices.length; i += 3)
          triangles.push(
            starts[n]! + indices[i]!,
            starts[n]! + indices[i + b!]!,
            starts[n]! + indices[i + c!]!,
          );
        yield;
      }
      made.setIndices(triangles);
      made.material = like.material;
      made.sideOrientation = like.sideOrientation;
      made.hasVertexAlpha = like.hasVertexAlpha;
      made.receiveShadows = like.receiveShadows;
      made.metadata = { ...made.metadata, role: like.metadata?.role };
      moldedLightRig(scene).include([made]);
      if (root.isDisposed() || !members.every(shown)) return;
      copy = made.createInstance("wreck-parts:torn");
      ours.add(copy);
      copy.parent = root;
      copy.isPickable = false;
      copy.layerMask = members[0]!.layerMask;
      const { role, remoteShipId } = members[0]!.metadata ?? {};
      copy.metadata = { role, remoteShipId, torn: true };
      copy.setEnabled(false);
      const group: Group = {
        ...{ members, source: made, copy, ready: false, on: false },
      };
      copy.onDisposeObservable.addOnce(() => made.dispose(false, false));
      groups.add(group);
      for (const part of members) groupOf.set(part, group);
    } finally {
      if (!copy) made.dispose(false, false);
      work = undefined;
    }
  }
  return {
    /** Something about the ship is shown in another way than before. */
    changed: () => void (look = true),
    /** This one is drawn with the others now. */
    has: (part: InstancedMesh) => !!groupOf.get(part)?.on,
    /** The next steps of putting them together. Undefined when there is nothing to do now. */
    work() {
      if (work || !look) return work;
      const alike = new Map<string, InstancedMesh[]>();
      for (const part of parts()) {
        if (
          groupOf.has(part) ||
          !shown(part) ||
          part.sourceMesh.getTotalVertices() > MOST_CORNERS
        )
          continue;
        // It fades in dots. Later.
        if (shareOf(part) !== 1) return;
        const key = lookOf(part);
        alike.set(key, [...(alike.get(key) ?? []), part]);
      }
      const [most] = [...alike.values()].sort((a, b) => b.length - a.length);
      if (!most || most.length < 2) return void (look = false);
      return (work = join(most));
    },
    /** Call in each picture. Says whether it shows other meshes now. */
    show() {
      let news = false;
      for (const group of [...groups]) {
        const { members, source, copy } = group,
          there = members.filter(shown).length;
        if (copy.isDisposed() || (there && there < members.length)) {
          drop(group);
          news = true;
          continue;
        }
        // Also the shader for it is there: they never vanish in between.
        group.ready ||= source.isReady(true, true);
        const on = there > 0 && group.ready;
        if (group.on === on) continue;
        group.on = on;
        copy.setEnabled(on);
        news = true;
      }
      return news;
    },
    /** Single again. */
    clear() {
      work?.return();
      work = undefined;
      for (const group of [...groups]) drop(group);
    },
  };
}
