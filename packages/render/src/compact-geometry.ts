import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { ToHalfFloat } from "@babylonjs/core/Misc/halfFloat";

/** Largest step of a colour on the screen, of 255. */
const COLOR_STEP = 0.5;
/** Largest turn of a normal, as a length; about a fiftieth of a degree. */
const NORMAL_STEP = 4e-4;

const onScreen = (linear: number) =>
  255 *
  (linear <= 0.0031308
    ? 12.92 * linear
    : 1.055 * Math.pow(linear, 1 / 2.4) - 0.055);

/** Four bytes where nobody can see the rounding, else four half floats, which
 * also hold light above 1. */
export function packColors(colors: ArrayLike<number>) {
  const bytes = new Uint8Array(colors.length);
  let small = true;
  for (let i = 0; i < colors.length; i++) {
    const value = colors[i]!,
      byte = Math.round(value * 255);
    if (byte < 0 || byte > 255) {
      small = false;
      break;
    }
    bytes[i] = byte;
    if (
      Math.abs(byte / 255 - value) > 1e-6 &&
      Math.abs(onScreen(byte / 255) - onScreen(value)) > COLOR_STEP
    ) {
      small = false;
      break;
    }
  }
  return small
    ? { data: bytes, type: VertexBuffer.UNSIGNED_BYTE, normalized: true }
    : {
        data: Uint16Array.from(colors, ToHalfFloat),
        type: VertexBuffer.HALF_FLOAT,
        normalized: false,
      };
}

/** Four numbers for each normal, as the graphics card wants them aligned: bytes
 * where all of them face along an axis or nearly so, else 16 bits. */
export function packNormals(normals: ArrayLike<number>) {
  const count = normals.length / 3;
  const pack = <T extends Int8Array | Int16Array>(out: T, top: number) => {
    let worst = 0;
    for (let i = 0; i < count; i++)
      for (let k = 0; k < 3; k++) {
        const value = normals[i * 3 + k]!,
          whole = Math.max(-top, Math.min(top, Math.round(value * top)));
        out[i * 4 + k] = whole;
        worst = Math.max(worst, Math.abs(whole / top - value));
      }
    return { data: out, worst };
  };
  const small = pack(new Int8Array(count * 4), 127);
  return small.worst <= NORMAL_STEP
    ? { data: small.data, type: VertexBuffer.BYTE }
    : {
        data: pack(new Int16Array(count * 4), 32767).data,
        type: VertexBuffer.SHORT,
      };
}

/**
 * Keeps the colours and normals of a still mesh in fewer bytes: 28 for each
 * point become 8 to 16. Reading them back gives floats as before. Not for a
 * mesh whose points are written again later.
 */
export function compactGeometry(mesh: Mesh) {
  const engine = mesh.getEngine();
  const put = (
    kind: string,
    size: number,
    {
      data,
      type,
      normalized,
    }: {
      data: Uint8Array | Int8Array | Uint16Array | Int16Array;
      type: number;
      normalized: boolean;
    },
  ) =>
    mesh.setVerticesBuffer(
      new VertexBuffer(
        engine,
        data,
        kind,
        false,
        false,
        4 * data.BYTES_PER_ELEMENT,
        false,
        0,
        size,
        type,
        normalized,
        true,
      ),
    );
  const isFloat = (kind: string, size: number) => {
    const buffer = mesh.getVertexBuffer(kind);
    return (
      buffer?.type === VertexBuffer.FLOAT &&
      !buffer.isUpdatable() &&
      buffer.getSize() === size
    );
  };
  if (isFloat(VertexBuffer.ColorKind, 4))
    put(
      VertexBuffer.ColorKind,
      4,
      packColors(mesh.getVerticesData(VertexBuffer.ColorKind)!),
    );
  if (isFloat(VertexBuffer.NormalKind, 3))
    put(VertexBuffer.NormalKind, 3, {
      ...packNormals(mesh.getVerticesData(VertexBuffer.NormalKind)!),
      normalized: true,
    });
}
