/**
 * The parts of one drone as one mesh, for a guard that flies alone: every part
 * is a draw of its own otherwise, and a single drone gains nothing from being
 * drawn many times at once. A part that turns is worked out here, and only then.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

/** Metres, and the same for a turn: a part that moved less than this since it was
 * last sent stays as it is. From afar a pixel is one to three centimetres. The
 * pods of a guard on its walk swing by more than this in every tenth picture. */
const STILL = 0.002;

export interface DronePiece {
  /** Which part of the model it is. */
  part: number;
  mesh: Mesh;
}

export function joinDrone(
  scene: Scene,
  name: string,
  pieces: readonly DronePiece[],
  /** Numbers of a vertex beside place, normal and paint slot, by name. */
  extra: Readonly<Record<string, number>> = {},
) {
  const total = pieces.reduce((n, p) => n + p.mesh.getTotalVertices(), 0),
    positions = new Float32Array(total * 3),
    normals = new Float32Array(total * 3),
    uvs = new Float32Array(total * 2),
    indices: number[] = [],
    marks = Object.entries(extra)
      .filter(([kind]) =>
        pieces.some(({ mesh }) => mesh.isVerticesDataPresent(kind)),
      )
      .map(([kind, size]) => ({
        kind,
        size,
        data: new Float32Array(total * size),
      }));
  let from = 0;
  const ranges = pieces.map(({ part, mesh }) => {
    const at = from;
    from += mesh.getTotalVertices();
    uvs.set(mesh.getVerticesData(VertexBuffer.UVKind)!, at * 2);
    for (const { kind, size, data } of marks) {
      const own = mesh.getVerticesData(kind);
      if (own) data.set(own, at * size);
    }
    for (const i of mesh.getIndices()!) indices.push(i + at);
    return {
      part,
      at,
      place: Float32Array.from(
        mesh.getVerticesData(VertexBuffer.PositionKind)!,
      ),
      way: Float32Array.from(mesh.getVerticesData(VertexBuffer.NormalKind)!),
      shown: new Float32Array(16).fill(NaN),
    };
  });
  const mesh = new Mesh(name, scene),
    data = new VertexData();
  Object.assign(data, { positions, normals, uvs, indices });
  data.applyToMesh(mesh, true);
  for (const { kind, size, data } of marks)
    mesh.setVerticesData(kind, data, false, size);
  mesh.sideOrientation = pieces[0]!.mesh.sideOrientation;
  return {
    mesh,
    /** `places`: every part of the model against the drone, or none where it
     * came off. True when something was sent to the graphics card. */
    move(places: readonly (Matrix | undefined)[]) {
      let moved = false;
      for (const { part, at, place, way, shown } of ranges) {
        const m = places[part]?.m;
        let same = true;
        for (let i = 0; i < 16; i++) {
          // Nothing is shown at first, and a part that came off is all zero.
          if (!(Math.abs(shown[i]! - (m ? m[i]! : 0)) < STILL)) same = false;
        }
        if (same) continue;
        moved = true;
        for (let i = 0; i < 16; i++) shown[i] = m ? m[i]! : 0;
        for (let i = 0; i < place.length; i += 3) {
          const x = place[i]!,
            y = place[i + 1]!,
            z = place[i + 2]!,
            u = way[i]!,
            v = way[i + 1]!,
            w = way[i + 2]!,
            o = at * 3 + i;
          for (let k = 0; k < 3; k++) {
            positions[o + k] =
              x * shown[k]! +
              y * shown[4 + k]! +
              z * shown[8 + k]! +
              shown[12 + k]!;
            normals[o + k] =
              u * shown[k]! + v * shown[4 + k]! + w * shown[8 + k]!;
          }
        }
      }
      if (moved) {
        // Not over the mesh: it has every draw prepared anew, as if it now had other kinds of numbers. Nobody
        // points at a drone by its triangles, and its bounds are kept by whoever flies it.
        mesh.getVertexBuffer(VertexBuffer.PositionKind)!.update(positions);
        mesh.getVertexBuffer(VertexBuffer.NormalKind)!.update(normals);
      }
      return moved;
    },
  };
}
export type JoinedDrone = ReturnType<typeof joinDrone>;
