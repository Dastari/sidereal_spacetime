/** Shared geometry + ray-box helpers for inspectable station objects (#742). */
import type { Ray } from "@babylonjs/core/Culling/ray";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

export interface StationInspectPart {
  positions: Float32Array;
  indices: Uint32Array;
  colors?: Float32Array;
  tint?: readonly [number, number, number];
}

export interface StationInspectModel {
  parts: readonly StationInspectPart[];
  min: readonly [number, number, number];
  max: readonly [number, number, number];
}

const invTmp = new Matrix(),
  originTmp = new Vector3(),
  dirTmp = new Vector3();

/** Exact distance along `ray` to an axis-aligned box transformed by `world`, or
 * undefined if the ray misses or hits behind `maxAt`. */
export function rayHitsTransformedBox(
  ray: Ray,
  world: Matrix,
  min: Vector3,
  max: Vector3,
  maxAt: number,
): number | undefined {
  if (!world.invertToRef(invTmp)) return undefined;
  Vector3.TransformCoordinatesToRef(ray.origin, invTmp, originTmp);
  Vector3.TransformNormalToRef(ray.direction, invTmp, dirTmp);
  let tMin = 0,
    tMax = maxAt;
  const o = [originTmp.x, originTmp.y, originTmp.z],
    d = [dirTmp.x, dirTmp.y, dirTmp.z],
    lo = [min.x, min.y, min.z],
    hi = [max.x, max.y, max.z];
  for (let i = 0; i < 3; i++) {
    const di = d[i]!;
    if (Math.abs(di) < 1e-9) {
      if (o[i]! < lo[i]! || o[i]! > hi[i]!) return undefined;
      continue;
    }
    let a = (lo[i]! - o[i]!) / di,
      b = (hi[i]! - o[i]!) / di;
    if (a > b) [a, b] = [b, a];
    if (a > tMin) tMin = a;
    if (b < tMax) tMax = b;
    if (tMin > tMax) return undefined;
  }
  return tMin >= 0 && tMin < maxAt ? tMin : undefined;
}

/** Extract transformed vertex parts from meshes (including batched InstancedMeshes). */
export function inspectModelFromMeshes(
  meshes: readonly AbstractMesh[],
  into: Matrix,
): StationInspectModel | undefined {
  const parts: StationInspectPart[] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const mesh of meshes) {
    if (mesh.isDisposed()) continue;
    const geom =
      mesh instanceof InstancedMesh
        ? mesh.sourceMesh
        : mesh instanceof Mesh
          ? mesh
          : undefined;
    if (!geom || geom.isDisposed() || !geom.getTotalVertices()) continue;
    const data = VertexData.ExtractFromMesh(geom, true, true);
    if (!data.positions || !data.indices) continue;
    data.normals = null;
    data.transform(mesh.computeWorldMatrix(true).multiply(into));
    const positions = Float32Array.from(data.positions),
      indices = Uint32Array.from(data.indices);
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = positions[i + k]!;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
    }
    parts.push({
      positions,
      indices,
      colors: data.colors ? Float32Array.from(data.colors) : undefined,
    });
  }
  return parts.length ? { parts, min, max } : undefined;
}

/** Build a `StationInspectModel` from pre-transformed `VertexData` pieces. */
export function inspectModelFromVertexData(
  items: readonly {
    data: VertexData;
    matrix: Matrix;
    tint?: readonly [number, number, number];
  }[],
): StationInspectModel | undefined {
  const parts: StationInspectPart[] = [];
  const min: [number, number, number] = [Infinity, Infinity, Infinity],
    max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const { data, matrix, tint } of items) {
    if (!data.positions || !data.indices) continue;
    const copy = new VertexData();
    copy.positions = Float32Array.from(data.positions);
    copy.indices = Uint32Array.from(data.indices);
    copy.transform(matrix);
    const positions = copy.positions as Float32Array,
      indices = copy.indices as Uint32Array;
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = positions[i + k]!;
        if (v < min[k]!) min[k] = v;
        if (v > max[k]!) max[k] = v;
      }
    }
    parts.push({
      positions,
      indices,
      colors: data.colors ? Float32Array.from(data.colors) : undefined,
      tint,
    });
  }
  return parts.length ? { parts, min, max } : undefined;
}
