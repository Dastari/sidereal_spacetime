/** (#2969) One mesh of the one material, put together from placed models. */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { createCompactMesh } from "../compact-geometry";
import { BEVELS, facesOf, plateBorders, type Faces } from "./piece-faces";

/** What a corner says: a row of the material list, two places in the palette, a part and a paint. */
export interface SurfaceKey {
  material: number;
  first: number;
  second: number;
  part: number;
  paint?: number;
}
export interface SurfaceShape {
  positions: ArrayLike<number>;
  normals: ArrayLike<number>;
  indices: ArrayLike<number>;
}
interface Placed extends SurfaceKey {
  shape: SurfaceShape;
  faces: Faces;
  /** 4 x 4, rows as Babylon keeps them: a point is a row in front of it. */
  matrix: ArrayLike<number>;
}

/** The same model stands in many places. */
const known = new WeakMap<object, WeakMap<object, Faces>>();
export function facesOnce({ positions, normals, indices }: SurfaceShape) {
  let of = known.get(positions);
  if (!of) known.set(positions, (of = new WeakMap()));
  let faces = of.get(indices);
  if (!faces) of.set(indices, (faces = facesOf(positions, normals, indices)));
  return faces;
}

export class SurfaceBatch {
  private readonly list: Placed[] = [];
  corners = 0;
  count = 0;
  /** Returns where its triangles and corners begin. */
  add(shape: SurfaceShape, matrix: ArrayLike<number>, key: SurfaceKey) {
    const at = { index: this.count, corner: this.corners },
      faces = facesOnce(shape);
    this.list.push({ ...key, shape, faces, matrix });
    this.corners += faces.source.length;
    this.count += faces.indices.length;
    return at;
  }
  build() {
    const { corners, count, list } = this,
      positions = new Float32Array(corners * 3),
      normals = new Float32Array(corners * 3),
      indices = new Uint32Array(count),
      keys = new Uint8Array(corners * 4),
      parts = new Uint16Array(corners * 2),
      plates = new Uint16Array(corners * 4);
    let corner = 0,
      index = 0;
    for (const { shape, faces, matrix: m, ...key } of list) {
      const { source, plate } = faces,
        n = source.length,
        // Directions of a stretched or mirrored model: the cofactors of its 3 x 3 part.
        t = [
          m[5]! * m[10]! - m[6]! * m[9]!,
          m[6]! * m[8]! - m[4]! * m[10]!,
          m[4]! * m[9]! - m[5]! * m[8]!,
          m[9]! * m[2]! - m[10]! * m[1]!,
          m[10]! * m[0]! - m[8]! * m[2]!,
          m[8]! * m[1]! - m[9]! * m[0]!,
          m[1]! * m[6]! - m[2]! * m[5]!,
          m[2]! * m[4]! - m[0]! * m[6]!,
          m[0]! * m[5]! - m[1]! * m[4]!,
        ],
        turned = m[0]! * t[0]! + m[1]! * t[1]! + m[2]! * t[2]! < 0;
      if (turned) for (let i = 0; i < 9; i++) t[i] = -t[i]!;
      for (let i = 0; i < n; i++) {
        const from = source[i]! * 3,
          to = (corner + i) * 3,
          x = shape.positions[from]!,
          y = shape.positions[from + 1]!,
          z = shape.positions[from + 2]!,
          a = shape.normals[from]!,
          b = shape.normals[from + 1]!,
          c = shape.normals[from + 2]!,
          u = a * t[0]! + b * t[3]! + c * t[6]!,
          v = a * t[1]! + b * t[4]! + c * t[7]!,
          w = a * t[2]! + b * t[5]! + c * t[8]!,
          long = Math.sqrt(u * u + v * v + w * w) || 1;
        positions[to] = x * m[0]! + y * m[4]! + z * m[8]! + m[12]!;
        positions[to + 1] = x * m[1]! + y * m[5]! + z * m[9]! + m[13]!;
        positions[to + 2] = x * m[2]! + y * m[6]! + z * m[10]! + m[14]!;
        normals[to] = u / long;
        normals[to + 1] = v / long;
        normals[to + 2] = w / long;
        const at = (corner + i) * 4;
        keys[at] = key.material;
        keys[at + 1] = key.first;
        keys[at + 2] = key.second;
        keys[at + 3] = plate[i] === BEVELS ? 255 : 0;
        parts[(corner + i) * 2] = key.part;
        parts[(corner + i) * 2 + 1] = key.paint ?? 0;
      }
      plateBorders(faces, positions, t, plates, corner);
      const own = faces.indices;
      for (let i = 0; i < own.length; i += 3) {
        indices[index + i] = corner + own[i]!;
        // A mirrored model turns its triangles over; keep their fronts outside.
        indices[index + i + 1] = corner + own[i + (turned ? 2 : 1)]!;
        indices[index + i + 2] = corner + own[i + (turned ? 1 : 2)]!;
      }
      corner += n;
      index += own.length;
    }
    return { positions, normals, indices, keys, parts, plates };
  }
  mesh(name: string, scene: Scene) {
    const made = this.build(),
      data = new VertexData();
    data.positions = made.positions;
    data.normals = made.normals;
    data.indices = made.indices;
    const mesh = createCompactMesh(name, scene, data);
    putSurface(mesh, made.keys, made.parts, made.plates);
    return { mesh, keys: made.keys };
  }
}

/** The three lists that the shader reads besides place and direction: 16 bytes a corner. */
export function putSurface(
  mesh: Mesh,
  keys: Uint8Array,
  parts: Uint16Array,
  plates: Uint16Array,
) {
  putKeys(mesh, keys);
  put(mesh, "surfacePart", parts, 2);
  put(mesh, "surfacePlate", plates, 4);
}
/** Another colour for some corners: only these four bytes go to the graphics card again. */
export const putKeys = (mesh: Mesh, keys: Uint8Array) =>
  put(mesh, "surfaceKey", keys, 4);
function put(
  mesh: Mesh,
  kind: string,
  values: Uint8Array | Uint16Array,
  size: number,
) {
  const { UNSIGNED_BYTE, UNSIGNED_SHORT } = VertexBuffer;
  mesh.setVerticesBuffer(
    new VertexBuffer(mesh.getEngine(), values, kind, {
      type: values instanceof Uint8Array ? UNSIGNED_BYTE : UNSIGNED_SHORT,
      ...{
        size,
        normalized: true,
        updatable: false,
        takeBufferOwnership: true,
      },
    }),
  );
}
