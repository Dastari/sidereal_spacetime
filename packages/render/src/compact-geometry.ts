import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ToHalfFloat } from "@babylonjs/core/Misc/halfFloat";

/** 16 bits for each number of a normal, with a fourth one that aligns them. */
function packNormals(normals: ArrayLike<number>) {
  const out = new Int16Array((normals.length / 3) * 4);
  for (let from = 0, to = 0; from < normals.length; from += 3, to += 4)
    for (let k = 0; k < 3; k++)
      out[to + k] = Math.round(
        Math.max(-1, Math.min(1, normals[from + k]!)) * 32767,
      );
  return out;
}
/** 16 bits for each number from 0 to 1, or nothing when one lies outside. */
function packShares(values: ArrayLike<number>) {
  const out = new Uint16Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (!(value >= 0 && value <= 1)) return undefined;
    out[i] = Math.round(value * 65535);
  }
  return out;
}

/**
 * Keeps the colours, normals and paint coordinates of a still mesh in half the
 * bytes. Colours are half floats, not bytes: the light baked into them goes far
 * above 1. The same formats for every mesh, as each other one costs a pipeline
 * on WebGPU. Reading them back gives floats as before. Meshes whose points are
 * written again later stay as they are.
 */
export function compactGeometry(mesh: Mesh) {
  const floats = (kind: string, size: number) => {
    const buffer = mesh.getVertexBuffer(kind);
    return buffer?.type === VertexBuffer.FLOAT &&
      !buffer.isUpdatable() &&
      buffer.getSize() === size
      ? mesh.getVerticesData(kind)
      : null;
  };
  const put = (
    kind: string,
    size: number,
    data: Uint16Array | Int16Array,
    type: number,
  ) =>
    mesh.setVerticesBuffer(
      new VertexBuffer(
        mesh.getEngine(),
        data,
        kind,
        false,
        false,
        // Four bytes are the smallest step a vertex buffer may have on WebGPU.
        size === 2 ? 4 : 8,
        false,
        0,
        size,
        type,
        type !== VertexBuffer.HALF_FLOAT,
        true,
      ),
    );
  const colors = floats(VertexBuffer.ColorKind, 4),
    normals = floats(VertexBuffer.NormalKind, 3),
    paints = floats(VertexBuffer.UV2Kind, 2),
    shares = paints && packShares(paints);
  if (colors)
    put(
      VertexBuffer.ColorKind,
      4,
      Uint16Array.from(colors, ToHalfFloat),
      VertexBuffer.HALF_FLOAT,
    );
  if (normals)
    put(VertexBuffer.NormalKind, 3, packNormals(normals), VertexBuffer.SHORT);
  if (shares) put(VertexBuffer.UV2Kind, 2, shares, VertexBuffer.UNSIGNED_SHORT);
}
