import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Geometry } from "@babylonjs/core/Meshes/geometry";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";

/** The same corners with other triangles. The corners of a merged hull are up to 20 MB: they stay on the card once,
 * and what moves them there moves both. The copy ends with the whole one. */
export function withTriangles(from: Mesh, name: string, indices: Uint32Array) {
  const scene = from.getScene(),
    mesh = from.clone(name, null, true),
    kinds = from.getVerticesDataKinds(),
    buffers = kinds.map((kind) => from.getVertexBuffer(kind)!);
  if (buffers.some((buffer) => !buffer.getBuffer())) {
    mesh.makeGeometryUnique();
    mesh.setIndices(indices);
    return mesh;
  }
  const geometry = new Geometry(Geometry.RandomId(), scene);
  for (const [i, buffer] of buffers.entries())
    geometry.setVerticesBuffer(
      new VertexBuffer(
        scene.getEngine(),
        buffer.getWrapperBuffer(),
        kinds[i]!,
        {
          stride: buffer.byteStride,
          offset: buffer.byteOffset,
          size: buffer.getSize(),
          type: buffer.type,
          normalized: buffer.normalized,
          instanced: buffer.getIsInstanced(),
          divisor: buffer.getInstanceDivisor(),
          useBytes: true,
          // They belong to the whole one.
          takeBufferOwnership: false,
        },
      ),
      from.getTotalVertices(),
    );
  geometry.setIndices(indices, from.getTotalVertices());
  geometry.applyToMesh(mesh);
  // Without them nothing of it can be drawn, as with every other copy of a ship.
  const end = from.onDisposeObservable.addOnce(() => mesh.dispose());
  mesh.onDisposeObservable.addOnce(() => end?.remove());
  return mesh;
}
