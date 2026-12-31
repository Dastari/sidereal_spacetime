/**
 * What is drawn of a room: finished buffers from `room-job.ts` as meshes. A mesh
 * holds many drawings side by side, and its corners list only those that are
 * shown now, so a wall is cut low or a cupboard gets its details without
 * another mesh.
 */
import type { Material } from "@babylonjs/core/Materials/material";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { meshOfChannels } from "../compact-geometry";
import type { MeshRole } from "../mesh-roles";
import type { StationDrawing } from "./room-drawing";
import type { RoomMeshData, RoomPart } from "./room-job";

/** Same bit as cabin-lighting: lit by the deck's own light, not by the sun. */
export const COVERED = 0x10000000;

/** Something of a room that is shown or not: a mesh, or a drawing that lies
 * with others in one. */
export interface RoomPiece {
  isEnabled(checkAncestors?: boolean): boolean;
  setEnabled(enabled: boolean): void;
}
export interface DrawnPiece extends RoomPiece {
  readonly name: string;
  readonly part: RoomPart;
  /** See-through glass. */
  readonly clear: boolean;
}

let numbers = 0;
/** For drawings and lightings, never the same twice. */
export const nextRoomNumber = () => ++numbers;

/** Nothing for a drawing with nothing on it. */
export function drawnPieces(
  name: string,
  drawing: StationDrawing,
  { clear = false, shown = true, once = false } = {},
): DrawnPiece[] {
  if (drawing.empty) return [];
  const { shapes } = drawing;
  return [
    {
      name,
      clear,
      part: { id: nextRoomNumber(), said: drawing.said(), shapes, once },
      isEnabled: () => shown,
      setEnabled(enabled) {
        shown = enabled;
      },
    },
  ];
}

export interface RoomBatchGroup {
  meshes: readonly RoomMeshData[];
  material: Material;
  role: MeshRole;
}
export interface RoomBatches {
  readonly meshes: readonly Mesh[];
  /** Draws what is enabled now. */
  update(): void;
  dispose(): void;
}
/** One mesh with each step. All of them are hidden until the last one. */
export function* roomBatchSteps(
  parent: TransformNode,
  prefix: string,
  groups: readonly RoomBatchGroup[],
  /** By their places in the job. */
  pieces: readonly DrawnPiece[],
  /** Which of them are shown first. */
  shown: (piece: DrawnPiece) => boolean = (piece) => piece.isEnabled(),
): Generator<void, RoomBatches> {
  const scene = parent.getScene(),
    batches: {
      mesh: Mesh;
      members: { piece: DrawnPiece; start: number; count: number }[];
      indices: Uint16Array | Uint32Array;
      buffer: Uint16Array | Uint32Array;
      /** Which members its corners list. */
      last: string;
    }[] = [];
  const fill = (
    batch: (typeof batches)[number],
    isShown: (piece: DrawnPiece) => boolean,
  ) => {
    const { mesh, members, indices, buffer } = batch;
    if (mesh.isDisposed()) return;
    let now = "",
      corners = 0;
    for (const { piece } of members) now += isShown(piece) ? 1 : 0;
    if (now === batch.last) return;
    batch.last = now;
    members.forEach(({ start, count }, i) => {
      if (now[i] === "0") return;
      buffer.set(indices.subarray(start, start + count), corners);
      corners += count;
    });
    if (corners) mesh.updateIndices(buffer.subarray(0, corners), 0, false);
  };
  const reveal = () => {
    for (const { mesh, last } of batches) mesh.setEnabled(last.includes("1"));
  };
  let finished = false;
  try {
    parent.computeWorldMatrix(true);
    for (const { meshes, material, role } of groups)
      for (const { tag, channels, vertices, indices, ...data } of meshes) {
        const members = data.members.map(({ part, ...range }) => ({
            ...range,
            piece: pieces[part]!,
          })),
          first = members[0]!.piece.name,
          mesh = meshOfChannels(
            members.length > 1 ? `${prefix}${tag}--${first}` : `${first}${tag}`,
            scene,
            channels,
            vertices,
            [new Vector3(...data.min), new Vector3(...data.max)],
          );
        const batch = {
          ...{ mesh, members, indices, buffer: indices.slice() },
          last: members.map(() => 1).join(""),
        };
        batches.push(batch);
        mesh.setEnabled(false);
        mesh.parent = parent;
        mesh.setIndices(indices, null, true);
        mesh.material = material;
        mesh.layerMask |= COVERED;
        mesh.receiveShadows = false;
        mesh.isPickable = false;
        mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_STANDARD;
        mesh.metadata = {
          role,
          nativeBatch: true,
          physicalQualification: "unqualified",
          trianglePlacements: [],
        };
        mesh.computeWorldMatrix(true);
        mesh.freezeWorldMatrix();
        fill(batch, shown);
        yield;
      }
    reveal();
    finished = true;
    return {
      meshes: batches.map(({ mesh }) => mesh),
      update() {
        for (const batch of batches) fill(batch, (piece) => piece.isEnabled());
        reveal();
      },
      dispose() {
        for (const { mesh } of batches) mesh.dispose(false, false);
      },
    };
  } finally {
    // Nobody wants it any more.
    if (!finished) for (const { mesh } of batches) mesh.dispose(false, false);
  }
}
