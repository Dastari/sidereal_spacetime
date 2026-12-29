/**
 * (#3024) What is drawn for the marks: small pieces cut out of the walls, floors and hulls that were hit (`cut.ts`), in
 * the same material but with the marks in its program, a hair in front of the place they were cut from. So a mark is lit,
 * cut down, faded and hidden like its wall, and everything without a mark is drawn exactly as if there were none.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { bouncesLike } from "../prefab-ship/orbital-bounce";
import { shaderBudget } from "../shader-budget";
import { cutUnder, type Disc, type Strip } from "./cut";
import type { PaneNow } from "./panes";
import { takesMarks, type Asked } from "./plugin";

/** Meshes that are looked at again in one picture: rooms and ships come, doors move. */
const LOOKED = 60;
/** A mark in the metres of its ship or station: x, up, -y. */
export interface PlacedMark {
  id: string;
  node: TransformNode;
  at: readonly [number, number, number];
  normal: readonly [number, number, number];
  radiusM: number;
  reachM: number;
}
interface Piece {
  /** None when nothing of it lies under a mark after all. */
  mesh?: Mesh;
  of: AbstractMesh;
  /** Which marks it was cut for, and out of which triangles. */
  key: string;
  indices: unknown;
}
const isInstance = (mesh: AbstractMesh): mesh is InstancedMesh =>
  mesh.isAnInstance;
/** The one that has the triangles. */
const shape = (mesh: AbstractMesh): Mesh =>
  isInstance(mesh) ? mesh.sourceMesh : (mesh as Mesh);

/** Corners from the buffers of a mesh, each a mixture of three of its own. */
function pieceOf(
  mesh: Mesh,
  strips: readonly Strip[],
  indices: ArrayLike<number>,
) {
  const { geometry } = mesh,
    corners = strips.reduce((n, s) => n + s.corners.length, 0),
    order: number[] = [];
  let first = 0;
  for (const { corners } of strips) {
    for (let i = 1; i + 1 < corners.length; i++)
      order.push(first, first + i, first + i + 1);
    first += corners.length;
  }
  const kinds = geometry!.getVerticesDataKinds().flatMap((kind) => {
    const from = geometry!.getVertexBuffer(kind)!;
    if (from.getIsInstanced()) return [];
    const data = mesh.getVerticesData(kind);
    if (!data) return [];
    const size = from.getSize(),
      out = new Float32Array(corners * size);
    let at = 0;
    for (const { triangle, corners } of strips)
      for (const share of corners)
        for (let k = 0; k < size; k++)
          out[at++] =
            share[0] * data[indices[triangle * 3]! * size + k]! +
            share[1] * data[indices[triangle * 3 + 1]! * size + k]! +
            share[2] * data[indices[triangle * 3 + 2]! * size + k]!;
    return [{ kind, size, out }];
  });
  return { kinds, order };
}

const turned = new Vector3(),
  moved = new Vector3(),
  back = new Matrix(),
  whole = new Matrix(),
  thin = new Matrix(),
  one = new Matrix();

export function createMarkedPieces(
  scene: Scene,
  asked: WeakMap<SubMesh, Asked>,
) {
  const pieces = new Map<string, Piece>(),
    /** Glass that leaves out its broken panes. */
    open = new Set<Mesh>(),
    /** Programs that were drawn with marks once: nothing is built when the first hit comes. */
    rehearsed = new WeakSet<Effect>(),
    turn = { at: 0 };
  let marks: readonly PlacedMark[] = [],
    panes: readonly { pane: PaneNow; node: TransformNode }[] = [],
    rehearsal: { piece: Mesh; effect: Effect; frames: number } | undefined,
    pause = 0,
    changed = false;

  const takes = (mesh: AbstractMesh) => {
    const { material } = mesh;
    return (
      !!material &&
      material.getClassName() === "PBRMaterial" &&
      !mesh.skeleton &&
      !mesh.metadata?.markPiece &&
      (takesMarks(mesh) || material.needAlphaBlendingForMesh(mesh))
    );
  };
  const usable = (mesh: AbstractMesh) =>
    !mesh.isDisposed() &&
    !!shape(mesh).geometry &&
    !!mesh.subMeshes?.length &&
    mesh.getTotalIndices() > 2;
  const below = (mesh: AbstractMesh, node: TransformNode) => {
    for (let up: unknown = mesh; up; up = (up as TransformNode).parent)
      if (up === node) return true;
    return false;
  };

  /** Follows what the owner of a mesh changes on it. */
  function follow(mesh: Mesh, of: AbstractMesh) {
    const source = shape(of);
    if (mesh.material !== source.material) mesh.material = source.material;
    mesh.isVisible = of.isVisible;
    mesh.visibility = source.visibility;
    mesh.layerMask = of.layerMask;
    mesh.renderingGroupId = source.renderingGroupId;
    mesh.receiveShadows = source.receiveShadows;
  }
  function make(
    of: AbstractMesh,
    strips: readonly Strip[],
    indices: ArrayLike<number>,
    place?: Matrix,
  ) {
    const source = shape(of),
      mesh = new Mesh(`${of.name}:marks`, scene),
      { role, seePlayer, shipLamps } = of.metadata ?? {},
      { kinds, order } = pieceOf(source, strips, indices);
    // What the shaders ask of the mesh. Nothing else may take it for a wall.
    mesh.metadata = { role, seePlayer, shipLamps, markPiece: true };
    mesh.isPickable = false;
    mesh.doNotSerialize = true;
    for (const { kind, size, out } of kinds)
      mesh.setVerticesBuffer(
        new VertexBuffer(scene.getEngine(), out, kind, false, false, size),
      );
    mesh.setIndices(order);
    mesh.parent = of;
    place?.decomposeToTransformNode(mesh);
    mesh.sideOrientation = source.sideOrientation;
    mesh.useVertexColors = source.useVertexColors;
    mesh.hasVertexAlpha = source.hasVertexAlpha;
    mesh.cullingStrategy = source.cullingStrategy;
    bouncesLike(source, mesh);
    // Lit by the lamps of its wall, whichever these are now.
    Object.defineProperty(mesh, "lightSources", {
      get: () => source.lightSources,
    });
    mesh._resyncLightSources = mesh._resyncLightSource = () => {};
    mesh._removeLightSource = () => {};
    follow(mesh, of);
    for (const part of mesh.subMeshes) asked.set(part, { marks: true });
    return mesh;
  }

  function lookAt(
    of: AbstractMesh,
    world: Matrix,
    id: string,
    thin?: Matrix,
  ): boolean {
    const source = shape(of),
      m = world.m,
      scale = Math.hypot(m[0]!, m[1]!, m[2]!) || 1,
      { minimum, maximum } = source.geometry!.extend,
      discs: Disc[] = [];
    let ready = false,
      key = "";
    /** Into the metres of the mesh, if it reaches so far. */
    const near = (
      node: TransformNode,
      at: readonly [number, number, number],
      reach: number,
    ) => {
      if (!ready) {
        world.invertToRef(back);
        ready = true;
      }
      node.computeWorldMatrix().multiplyToRef(back, whole);
      Vector3.TransformCoordinatesFromFloatsToRef(...at, whole, moved);
      const r = reach / scale;
      return (
        moved.x > minimum.x - r &&
        moved.x < maximum.x + r &&
        moved.y > minimum.y - r &&
        moved.y < maximum.y + r &&
        moved.z > minimum.z - r &&
        moved.z < maximum.z + r &&
        below(of, node)
      );
    };
    for (const { id, node, at, normal, radiusM, reachM } of marks) {
      if (!near(node, at, Math.max(radiusM, reachM))) continue;
      Vector3.TransformNormalFromFloatsToRef(...normal, whole, turned);
      turned.normalize();
      discs.push({
        at: [moved.x, moved.y, moved.z],
        normal: [turned.x, turned.y, turned.z],
        radius: radiusM / scale,
        reach: reachM / scale,
      });
      key += `${id}:${radiusM.toFixed(3)}:${discs
        .at(-1)!
        .at.map((v) => v.toFixed(3))
        .join()};`;
    }
    const known = pieces.get(id),
      indices = source.getIndices();
    if (
      (known?.key ?? "") !== key ||
      (known && known.indices !== indices) ||
      known?.mesh?.isDisposed()
    ) {
      changed = true;
      known?.mesh?.dispose();
      pieces.delete(id);
      const positions =
        key && source.getVerticesData(VertexBuffer.PositionKind);
      if (positions && indices) {
        const strips = cutUnder(positions, indices, discs, scale),
          mesh = strips.length ? make(of, strips, indices, thin) : undefined;
        pieces.set(id, { mesh, of, key, indices });
      }
    }
    return (
      !!source.material?.needAlphaBlendingForMesh(source) &&
      panes.some(({ pane, node }) => {
        const [x, floor, z] = pane.middle;
        return near(node, [x, floor + (pane.low + pane.high) / 2, z], 0.2);
      })
    );
  }
  function look(mesh: AbstractMesh) {
    if (!usable(mesh) || !takes(mesh)) return;
    const source = shape(mesh);
    let holes = false;
    if (source === mesh && source.hasThinInstances) {
      // Not `thinInstanceGetWorldMatrices`: its list is made once, and is too short when more copies are shown later.
      const { matrixData } = source._thinInstanceDataStorage,
        world = source.computeWorldMatrix(),
        count = Math.min(
          source.thinInstanceCount,
          (matrixData?.length ?? 0) / 16,
        );
      for (let i = 0; i < count; i++) {
        Matrix.FromArrayToRef(matrixData!, i * 16, thin);
        thin.multiplyToRef(world, one);
        if (lookAt(mesh, one, `${mesh.uniqueId}:${i}`, thin)) holes = true;
      }
    } else holes = lookAt(mesh, mesh.computeWorldMatrix(), `${mesh.uniqueId}`);
    // Copies share their glass: once one of them is broken, all of them ask where.
    if (holes) open.add(source);
    const first = source.subMeshes[0]!,
      wanted = panes.length > 0 && open.has(source);
    if (wanted === !!asked.get(first)?.holes) return;
    if (!wanted) open.delete(source);
    asked.set(first, { holes: wanted });
    // A frozen material asks no more by itself.
    first._drawWrapper._wasPreviouslyReady = false;
    first.materialDefines?.markAsUnprocessed();
    changed = true;
  }

  /** One program after the other is drawn with marks on a triangle that has none, so nothing is seen of it. */
  function rehearse() {
    if (rehearsal) {
      const { piece, effect } = rehearsal,
        ready = !piece.isDisposed() && piece.subMeshes[0]?.effect?.isReady();
      if (ready && ++pause < 3) return;
      if (!ready && !piece.isDisposed() && ++rehearsal.frames < 600) return;
      if (ready) rehearsed.add(effect);
      piece.dispose();
      rehearsal = undefined;
      pause = 0;
      return;
    }
    // Not in a picture that builds a program already, and with a breath between two of these.
    if (++pause < 8 || shaderBudget(scene).due("background")) return;
    const active = scene.getActiveMeshes();
    for (let i = 0; i < active.length; i++) {
      const mesh = active.data[i]!,
        source = shape(mesh);
      if (!usable(mesh) || !takes(mesh)) continue;
      const { effect } = source.subMeshes[0]!,
        indices = source.getIndices();
      if (!effect?.isReady() || rehearsed.has(effect) || !indices) continue;
      const corners = [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ] as const;
      rehearsal = {
        ...{ effect, frames: 0 },
        piece: make(mesh, [{ triangle: 0, corners }], indices),
      };
      rehearsal.piece.alwaysSelectAsActiveMesh = true;
      pause = 0;
      return;
    }
  }
  function lookAtAll() {
    for (const [id, { mesh, of }] of pieces)
      if (of.isDisposed() || mesh?.isDisposed()) {
        mesh?.dispose();
        pieces.delete(id);
        changed = true;
      }
    for (const mesh of [...scene.meshes]) look(mesh);
  }
  return {
    show(
      next: readonly PlacedMark[],
      broken: readonly { pane: PaneNow; node: TransformNode }[],
    ) {
      if (!next.length && !broken.length && !marks.length && !panes.length)
        return;
      marks = next;
      panes = broken;
      lookAtAll();
    },
    /** Each frame. True when something is drawn otherwise. `drawable`: the pictures of the marks are there. */
    step(drawable: boolean) {
      if (drawable) rehearse();
      for (const piece of pieces.values()) {
        if (piece.of.isDisposed()) continue;
        // The leaf of a door slides under the mark that it was hit with.
        if (!isInstance(piece.of) && (piece.of as Mesh).hasThinInstances)
          look(piece.of);
        if (piece.mesh && !piece.mesh.isDisposed())
          follow(piece.mesh, piece.of);
      }
      if (marks.length || panes.length) {
        const { meshes } = scene;
        for (let i = Math.min(LOOKED, meshes.length); i > 0; i--)
          look(meshes[turn.at++ % meshes.length]!);
      }
      const was = changed;
      changed = false;
      return was;
    },
    /** Further draws now, for a test. */
    get parts() {
      return [...pieces.values()].filter(({ mesh }) => mesh).length;
    },
    get rehearsing() {
      return !!rehearsal;
    },
  };
}
