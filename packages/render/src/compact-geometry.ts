import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ToHalfFloat } from "@babylonjs/core/Misc/halfFloat";
import type { Scene } from "@babylonjs/core/scene";
import { packLight, unpackLight } from "./packed-light";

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

export interface CompactOptions {
  /** Four bytes for a colour, for a material that `readsPackedLight`: `pack`
   * them, or `keep` the ones that a mesh with such colours handed out. */
  light?: "pack" | "keep";
  /** Leaves the mesh off the graphics card until `uploadGeometry`. It must not
   * be drawn before. */
  held?: boolean;
}

/** True for a mesh whose colours are packed light. */
export const hasPackedLight = (mesh: Mesh) =>
  mesh.getVertexBuffer(VertexBuffer.ColorKind)?.type ===
  VertexBuffer.UNSIGNED_BYTE;

const isCompact = (mesh: Mesh) =>
  mesh.getVertexBuffer(VertexBuffer.NormalKind)?.type === VertexBuffer.SHORT;

/** The colours of a mesh as light, whichever way they are kept. */
export function lightOf(mesh: Mesh) {
  const colors = mesh.getVerticesData(VertexBuffer.ColorKind);
  return colors && hasPackedLight(mesh) ? unpackLight(colors) : colors;
}
/** The points of a mesh as a copy to work with, its colours as light. */
export function pointsOf(mesh: Mesh) {
  const data = VertexData.ExtractFromMesh(mesh, true, true);
  if (data.colors && hasPackedLight(mesh))
    data.colors = unpackLight(data.colors);
  return data;
}

function compact(geometry: Geometry, light: CompactOptions["light"]) {
  const floats = (kind: string, size: number) => {
    const buffer = geometry.getVertexBuffer(kind);
    return buffer?.type === VertexBuffer.FLOAT && buffer.getSize() === size
      ? geometry.getVerticesData(kind)
      : null;
  };
  const put = (
    kind: string,
    size: number,
    data: Uint8Array | Uint16Array | Int16Array,
    type: number,
    // Four bytes are the smallest step a vertex buffer may have on WebGPU.
    stride: number,
  ) =>
    geometry.setVerticesBuffer(
      new VertexBuffer(
        geometry.getEngine(),
        data,
        kind,
        false,
        true,
        stride,
        false,
        0,
        size,
        type,
        type !== VertexBuffer.HALF_FLOAT,
        true,
      ),
    );
  const { ColorKind, NormalKind, UV2Kind } = VertexBuffer,
    colors = floats(ColorKind, 4),
    normals = floats(NormalKind, 3),
    paints = floats(UV2Kind, 2),
    shares = paints && packShares(paints);
  if (colors && light)
    put(
      ColorKind,
      4,
      light === "pack"
        ? packLight(colors)
        : Uint8Array.from(colors, (v) => Math.round(v * 255)),
      VertexBuffer.UNSIGNED_BYTE,
      4,
    );
  else if (colors)
    put(
      ColorKind,
      4,
      Uint16Array.from(colors, ToHalfFloat),
      VertexBuffer.HALF_FLOAT,
      8,
    );
  if (normals) put(NormalKind, 3, packNormals(normals), VertexBuffer.SHORT, 8);
  if (shares) put(UV2Kind, 2, shares, VertexBuffer.UNSIGNED_SHORT, 4);
}

function compactGeometry(
  scene: Scene,
  data: VertexData,
  light: CompactOptions["light"],
) {
  // Without a mesh, a geometry keeps its numbers to itself.
  const geometry = new Geometry(Geometry.RandomId(), scene, data);
  compact(geometry, light);
  return geometry;
}
/** Gives a mesh other points, their colours as light, kept as it kept its own. */
export function replacePoints(mesh: Mesh, data: VertexData) {
  if (!isCompact(mesh)) return data.applyToMesh(mesh);
  const before = mesh.geometry;
  compactGeometry(
    mesh.getScene(),
    data,
    hasPackedLight(mesh) ? "pack" : undefined,
  ).applyToMesh(mesh);
  // Nothing else lets go of the old points, on the graphics card too.
  if (before && !before.meshes.length) before.dispose();
}

/**
 * A still mesh whose colours, normals and paint coordinates take half the bytes
 * or less. Colours are half floats or packed light, not plain bytes: the light
 * baked into them goes far above 1. The same formats for every mesh, as each
 * other one costs a pipeline on WebGPU. Reading them back gives floats as
 * before. Only the small form ever goes to the graphics card.
 */
export function createCompactMesh(
  name: string,
  scene: Scene,
  data: VertexData,
  { light, held = false }: CompactOptions = {},
) {
  const mesh = new Mesh(name, scene),
    geometry = compactGeometry(scene, data, light);
  if (!held) {
    geometry.applyToMesh(mesh);
    return mesh;
  }
  geometry.delayLoadState = Constants.DELAYLOADSTATE_NOTLOADED;
  geometry.applyToMesh(mesh);
  geometry.delayLoadState = Constants.DELAYLOADSTATE_NONE;
  // A graphics card that comes back gets what was on it, not this.
  geometry._rebuild = () => {};
  const { minimum, maximum } = geometry.extend;
  mesh.setBoundingInfo(new BoundingInfo(minimum, maximum));
  mesh.subMeshes = [];
  new SubMesh(
    0,
    0,
    geometry.getTotalVertices(),
    0,
    geometry.getTotalIndices(),
    mesh,
  );
  return mesh;
}

/** Brings a held mesh to the graphics card; any other one is there already. */
export function uploadGeometry(mesh: Mesh) {
  const { geometry } = mesh;
  if (!geometry || geometry.getIndexBuffer()) return;
  delete (geometry as Partial<Geometry>)._rebuild;
  for (const buffer of Object.values(geometry.getVertexBuffers() ?? {}))
    if (!buffer.getBuffer()) buffer.create();
  const indices = geometry.getIndices();
  if (indices?.length) geometry.setIndices(indices);
}
