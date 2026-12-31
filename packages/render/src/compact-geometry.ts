import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { ToHalfFloat } from "@babylonjs/core/Misc/halfFloat";
import type { Scene } from "@babylonjs/core/scene";
import { packLight, unpackLight } from "./packed-light";

const number = new Float32Array(1),
  bits = new Uint32Array(number.buffer);
/** Babylon only cuts the last bits off, which would make every colour darker. */
function nearestHalf(value: number) {
  number[0] = value;
  bits[0]! += 0x1000;
  return ToHalfFloat(number[0]);
}
/** Half floats. Most points have the colour of the one before them. */
function halfFloats(colors: ArrayLike<number>) {
  const out = new Uint16Array(colors.length);
  for (let i = 0; i < out.length; i += 4) {
    const same =
      i > 0 &&
      colors[i] === colors[i - 4] &&
      colors[i + 1] === colors[i - 3] &&
      colors[i + 2] === colors[i - 2] &&
      colors[i + 3] === colors[i - 1];
    for (let k = i; k < i + 4; k++)
      out[k] = same ? out[k - 4]! : nearestHalf(colors[k]!);
  }
  return out;
}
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
  /** Already packed by the vertex builder. Supply instead of data.colors. */
  packedLight?: Uint8Array;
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

function put(
  geometry: Geometry,
  kind: string,
  size: number,
  data: Uint8Array | Uint16Array | Int16Array,
  type: number,
  // Four bytes are the smallest step a vertex buffer may have on WebGPU.
  stride: number,
) {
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
}
const putColors = (geometry: Geometry, colors: ArrayLike<number>) =>
  put(
    geometry,
    VertexBuffer.ColorKind,
    4,
    halfFloats(colors),
    VertexBuffer.HALF_FLOAT,
    8,
  );

/** A joined mesh hands back normalized floats for its packed light bytes.
 * Uint8Array.from with a mapper first collects the entire float iterator. */
function keepLight(colors: ArrayLike<number>) {
  const bytes = new Uint8Array(colors.length);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Math.round(colors[i]! * 255);
  return bytes;
}

function compact(geometry: Geometry, light: CompactOptions["light"]) {
  const floats = (kind: string, size: number) => {
    const buffer = geometry.getVertexBuffer(kind);
    return buffer?.type === VertexBuffer.FLOAT && buffer.getSize() === size
      ? geometry.getVerticesData(kind)
      : null;
  };
  const { ColorKind, NormalKind, UV2Kind } = VertexBuffer,
    colors = floats(ColorKind, 4),
    normals = floats(NormalKind, 3),
    paints = floats(UV2Kind, 2),
    shares = paints && packShares(paints);
  if (colors && light)
    put(
      geometry,
      ColorKind,
      4,
      light === "pack" ? packLight(colors) : keepLight(colors),
      VertexBuffer.UNSIGNED_BYTE,
      4,
    );
  else if (colors) putColors(geometry, colors);
  if (normals)
    put(geometry, NormalKind, 3, packNormals(normals), VertexBuffer.SHORT, 8);
  if (shares) put(geometry, UV2Kind, 2, shares, VertexBuffer.UNSIGNED_SHORT, 4);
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
/** `setVerticesData("color", …)` in half the bytes, for a mesh that gets a new
 * paint now and then. Light above 1 stays, and the number of a ship's finish in
 * the fourth channel stays exact. Not for colours that change in place: those
 * need floats. */
export function setCompactColors(mesh: Mesh, colors: ArrayLike<number>) {
  const geometry = mesh.geometry!;
  putColors(geometry, colors);
  // Babylon brings the numbers to the graphics card only with their first mesh.
  if (geometry.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer())
    geometry.getVertexBuffer(VertexBuffer.ColorKind)!.create();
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
  { light, packedLight, held = false }: CompactOptions = {},
) {
  const mesh = new Mesh(name, scene),
    geometry = compactGeometry(scene, data, light);
  if (packedLight)
    put(
      geometry,
      VertexBuffer.ColorKind,
      4,
      packedLight,
      VertexBuffer.UNSIGNED_BYTE,
      4,
    );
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

/** One kind of numbers of a mesh, as its buffer holds them. */
export interface PointChannel {
  kind: string;
  data: Float32Array | Int16Array | Uint16Array | Uint8Array;
  /** Numbers from one point to the next. */
  stride: number;
  /** Two channels with the same one can be laid behind each other. */
  format: string;
}
/** Undefined for a buffer that holds more than the points of its mesh. */
export function pointChannel(
  buffer: VertexBuffer | null,
  vertices: number,
): PointChannel | undefined {
  const data = buffer?.getData();
  if (
    !buffer ||
    !(
      data instanceof Float32Array ||
      data instanceof Int16Array ||
      data instanceof Uint16Array ||
      data instanceof Uint8Array
    )
  )
    return undefined;
  const stride = buffer.byteStride / data.BYTES_PER_ELEMENT;
  if (
    buffer.byteOffset ||
    buffer.getIsInstanced() ||
    data.length !== stride * vertices
  )
    return undefined;
  const kind = buffer.getKind();
  return {
    kind,
    data,
    stride,
    format: [
      buffer.getSize(),
      buffer.type,
      Number(buffer.normalized),
      stride,
    ].join(),
  };
}
/** A still mesh of numbers that are in their buffers' form already. It has no corners yet.
 * `extent`: its lowest and highest corner, for a caller that knows them. */
export function meshOfChannels(
  name: string,
  scene: Scene,
  channels: readonly PointChannel[],
  vertices: number,
  extent?: readonly [min: Vector3, max: Vector3],
) {
  const mesh = new Mesh(name, scene),
    geometry = new Geometry(Geometry.RandomId(), scene);
  if (extent) {
    geometry.useBoundingInfoFromGeometry = true;
    geometry._boundingInfo = new BoundingInfo(...extent);
  }
  for (const { kind, data, stride, format } of channels) {
    const [size, type, normalized] = format.split(",").map(Number) as [
      number,
      number,
      number,
    ];
    geometry.setVerticesBuffer(
      new VertexBuffer(
        scene.getEngine(),
        data,
        kind,
        false,
        true,
        stride * data.BYTES_PER_ELEMENT,
        false,
        0,
        size,
        type,
        !!normalized,
        true,
      ),
      vertices,
    );
  }
  geometry.applyToMesh(mesh);
  return mesh;
}
