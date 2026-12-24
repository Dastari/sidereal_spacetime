import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { PickingInfo } from "@babylonjs/core/Collisions/pickingInfo";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";

// The deck batches keep triangles in placement order. A small block usually
// covers only one fixture, even when its parent spans the entire ship.
const blockSize = 3 * 64;
const indexedFrom = 1536;
interface TriangleIndex {
  p: ArrayLike<number>;
  indices: ArrayLike<number>;
  /** Six floats per block: minimum then maximum. */
  boxes: Float64Array;
}
function buildIndex(
  p: ArrayLike<number>,
  indices: ArrayLike<number>,
): TriangleIndex {
  const boxes = new Float64Array(Math.ceil(indices.length / blockSize) * 6);
  for (let start = 0, o = 0; start < indices.length; start += blockSize) {
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    const end = Math.min(indices.length, start + blockSize);
    for (let i = start; i < end; i++) {
      const j = indices[i] * 3,
        x = p[j],
        y = p[j + 1],
        z = p[j + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    boxes[o++] = x0;
    boxes[o++] = y0;
    boxes[o++] = z0;
    boxes[o++] = x1;
    boxes[o++] = y1;
    boxes[o++] = z1;
  }
  return { p, indices, boxes };
}

const cache = new WeakMap<AbstractMesh, TriangleIndex>();
/** Prepare at batch assembly so the first pick pays no index construction cost. */
export function primeCombatPick(mesh: AbstractMesh) {
  if (mesh.getTotalIndices() < indexedFrom) return;
  const positions = mesh.getVerticesData("position"),
    indices = mesh.getIndices();
  if (positions && indices) cache.set(mesh, buildIndex(positions, indices));
}

// Result of the latest triangle walk, so rejected meshes allocate nothing.
let face = -1,
  hitU = 0,
  hitV = 0;
/** Babylon's `Ray.intersectsTriangle` over flat buffers. Returns the nearest
 * local distance below `limit`, or `limit`; the first equal face wins. */
function nearestTriangle(
  ray: Ray,
  p: ArrayLike<number>,
  idx: ArrayLike<number>,
  start: number,
  end: number,
  limit: number,
  /** Only faces that are turned this way: the sign of `det`; 0 for both. */
  side = 0,
) {
  const ox = ray.origin.x,
    oy = ray.origin.y,
    oz = ray.origin.z,
    dx = ray.direction.x,
    dy = ray.direction.y,
    dz = ray.direction.z,
    low = -ray.epsilon,
    high = 1 + ray.epsilon;
  for (let i = start; i + 2 < end; i += 3) {
    const a = idx[i] * 3,
      b = idx[i + 1] * 3,
      c = idx[i + 2] * 3;
    const ax = p[a],
      ay = p[a + 1],
      az = p[a + 2];
    const e1x = p[b] - ax,
      e1y = p[b + 1] - ay,
      e1z = p[b + 2] - az,
      e2x = p[c] - ax,
      e2y = p[c + 1] - ay,
      e2z = p[c + 2] - az;
    const px = dy * e2z - dz * e2y,
      py = dz * e2x - dx * e2z,
      pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (det === 0 || det * side < 0) continue;
    const inv = 1 / det;
    const tx = ox - ax,
      ty = oy - ay,
      tz = oz - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < low || u > high) continue;
    const qx = ty * e1z - tz * e1y,
      qy = tz * e1x - tx * e1z,
      qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < low || u + v > high) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t >= 0 && t < limit) {
      limit = t;
      face = i / 3;
      hitU = 1 - u - v;
      hitV = u;
    }
  }
  return limit;
}
function nearestIndexed(
  ray: Ray,
  index: TriangleIndex,
  limit: number,
  side = 0,
) {
  const { p, indices, boxes } = index;
  const ox = ray.origin.x,
    oy = ray.origin.y,
    oz = ray.origin.z;
  // Dividing by zero gives the correct unbounded slab except on its exact
  // boundary, where a tiny direction avoids 0 * Infinity.
  const ix = 1 / (ray.direction.x || 1e-30),
    iy = 1 / (ray.direction.y || 1e-30),
    iz = 1 / (ray.direction.z || 1e-30);
  // The triangle test accepts a sliver beyond each edge, in edge lengths.
  const slack = ray.epsilon * 2;
  for (let o = 0, start = 0; o < boxes.length; o += 6, start += blockSize) {
    const x0 = boxes[o],
      y0 = boxes[o + 1],
      z0 = boxes[o + 2],
      x1 = boxes[o + 3],
      y1 = boxes[o + 4],
      z1 = boxes[o + 5];
    let pad = (x1 - x0) * slack + 1e-5;
    let a = (x0 - pad - ox) * ix,
      b = (x1 + pad - ox) * ix;
    let near = a < b ? a : b,
      far = a < b ? b : a;
    if (far < 0 || near > limit) continue;
    pad = (y1 - y0) * slack + 1e-5;
    a = (y0 - pad - oy) * iy;
    b = (y1 + pad - oy) * iy;
    if (a > b) {
      const swap = a;
      a = b;
      b = swap;
    }
    if (a > near) near = a;
    if (b < far) far = b;
    if (near > far || far < 0 || near > limit) continue;
    pad = (z1 - z0) * slack + 1e-5;
    a = (z0 - pad - oz) * iz;
    b = (z1 + pad - oz) * iz;
    if (a > b) {
      const swap = a;
      a = b;
      b = swap;
    }
    if (a > near) near = a;
    if (b < far) far = b;
    if (near > far || far < 0 || near > limit) continue;
    limit = nearestTriangle(
      ray,
      p,
      indices,
      start,
      Math.min(indices.length, start + blockSize),
      limit,
      side,
    );
  }
  return limit;
}

/** One rigid, indexed triangle list: exactly what Babylon tests triangle by
 * triangle. Skins, morphs, instances, lines and material splits stay with it. */
function plainTriangles(mesh: AbstractMesh) {
  if (
    mesh.getClassName() !== "Mesh" ||
    mesh.hasThinInstances ||
    mesh.skeleton ||
    mesh.morphTargetManager ||
    mesh.subMeshes?.length !== 1 ||
    mesh.isWorldMatrixCameraDependent()
  )
    return false;
  const sub = mesh.subMeshes[0];
  return (
    sub.indexStart === 0 &&
    sub.indexCount > 0 &&
    sub.indexCount === mesh.getTotalIndices() &&
    sub.getMaterial()?.fillMode === Constants.MATERIAL_TriangleFillMode
  );
}

/** Drop-in nearest `scene.pickWithRay`: same mesh, face, thin instance and
 * distance, without expanding every batch into a vector per vertex. Hits at or
 * beyond `maxDistance` may be omitted, which lets an occlusion test stop early. */
export function createIndexedPicker(scene: Scene) {
  const inverse = Matrix.Identity(),
    local = Ray.Zero(),
    origin = Vector3.Zero(),
    offset = Vector3.Zero();
  return (
    ray: Ray,
    accepts: (mesh: AbstractMesh) => boolean,
    maxDistance = Infinity,
  ): PickingInfo => {
    let nearest = Infinity;
    let picked: PickingInfo | undefined;
    const other = scene.pickWithRay(ray, (mesh, thinInstance) => {
      if (!accepts(mesh)) return false;
      if (thinInstance !== -1 || !plainTriangles(mesh)) return true;
      const world = mesh.computeWorldMatrix(false);
      world.invertToRef(inverse);
      Ray.TransformToRef(ray, inverse, local);
      if (!local.intersectsBox(mesh.getBoundingInfo().boundingBox))
        return false;
      const p = mesh.getVerticesData("position"),
        idx = mesh.getIndices();
      if (!p || !idx) return true;
      // Local distances scale with the mesh. Carry the world limit across,
      // rounded up, so farther batches skip their blocks.
      Vector3.TransformNormalToRef(ray.direction, inverse, offset);
      const bound = Math.min(nearest, maxDistance) * offset.length();
      const limit = Math.min(local.length, bound * (1 + 1e-6) + 1e-6);
      let t: number;
      // Only authored batches are cached: their edits replace whole buffers.
      // Anything else may be rewritten in place and is read directly.
      if (mesh.metadata?.authoredStudy && idx.length >= indexedFrom) {
        let index = cache.get(mesh);
        if (index?.p !== p || index.indices !== idx) {
          index = buildIndex(p, idx);
          cache.set(mesh, index);
        }
        t = nearestIndexed(local, index, limit);
      } else t = nearestTriangle(local, p, idx, 0, idx.length, limit);
      if (t >= limit) return false;
      Vector3.TransformCoordinatesToRef(local.origin, world, origin);
      local.direction.scaleToRef(t, offset);
      Vector3.TransformNormalToRef(offset, world, offset);
      const distance = offset.length();
      if (distance >= nearest) return false;
      nearest = distance;
      picked ??= new PickingInfo();
      picked.hit = true;
      picked.distance = distance;
      picked.pickedPoint = origin.add(offset);
      picked.pickedMesh = mesh;
      picked.faceId = picked.subMeshFaceId = face;
      picked.subMeshId = 0;
      picked.bu = hitU;
      picked.bv = hitV;
      picked.ray = ray;
      return false;
    });
    if (!picked) return other ?? new PickingInfo();
    if (!other?.hit || other.distance > nearest) return picked;
    // Babylon keeps the earlier scene mesh when two surfaces coincide.
    return other.distance < nearest ||
      scene.meshes.indexOf(other.pickedMesh!) <
        scene.meshes.indexOf(picked.pickedMesh!)
      ? other
      : picked;
  };
}
export function createCombatPicker(scene: Scene) {
  const pick = createIndexedPicker(scene);
  return (
    ray: Ray,
    accepts: (mesh: AbstractMesh) => boolean,
    maxDistance?: number,
  ) => pick(ray, accepts, maxDistance).pickedPoint ?? undefined;
}

/** The sign of `det` for the faces of a mesh that are drawn; 0 when both are. */
function drawnSide(mesh: AbstractMesh, world: Matrix) {
  const { material } = mesh;
  if (!material || !material.backFaceCulling) return 0;
  const source = (mesh as InstancedMesh).sourceMesh ?? (mesh as Mesh),
    orientation = material.sideOrientation ?? source.sideOrientation;
  return (
    (orientation === Constants.MATERIAL_CounterClockWiseSideOrientation
      ? 1
      : -1) *
    (material.cullBackFaces ? 1 : -1) *
    (mesh.getScene().useRightHandedSystem ? 1 : -1) *
    (world.determinant() < 0 ? -1 : 1)
  );
}
/** How far a ray with a unit direction goes to a mesh, or undefined when it does
 * not meet it before `maxDistance`. For looks only: a large batch is indexed once
 * and later small edits are missed. Skinned meshes are never met; copies of one
 * mesh only with `copies`. `drawn`: only the sides that the picture shows. */
export function createDistanceTest() {
  const inverse = Matrix.Identity(),
    ray = Ray.Zero(),
    local = Ray.Zero(),
    offset = Vector3.Zero(),
    placed = Matrix.Identity();
  function along(
    mesh: AbstractMesh,
    world: Matrix,
    direction: Vector3,
    maxDistance: number,
    side: number,
  ) {
    const p = mesh.getVerticesData("position"),
      indices = mesh.getIndices();
    if (!p || !indices) return maxDistance;
    world.invertToRef(inverse);
    Ray.TransformToRef(ray, inverse, local);
    Vector3.TransformNormalToRef(direction, inverse, offset);
    const scale = offset.length(),
      limit = maxDistance * scale;
    if (indices.length < indexedFrom)
      return (
        nearestTriangle(local, p, indices, 0, indices.length, limit, side) /
        scale
      );
    const key = (mesh as InstancedMesh).sourceMesh ?? mesh;
    let index = cache.get(key);
    if (index?.p !== p || index.indices !== indices) {
      index = buildIndex(p, indices);
      cache.set(key, index);
    }
    return nearestIndexed(local, index, limit, side) / scale;
  }
  return (
    mesh: AbstractMesh,
    origin: Vector3,
    direction: Vector3,
    maxDistance: number,
    { copies = false, drawn = false } = {},
  ): number | undefined => {
    if (mesh.skeleton || (mesh.hasThinInstances && !copies)) return undefined;
    ray.origin.copyFrom(origin);
    ray.direction.copyFrom(direction);
    ray.length = maxDistance;
    // Babylon's own sphere test takes the centre in the space of the mesh.
    const bounds = mesh.getBoundingInfo();
    const { centerWorld, radiusWorld } = bounds.boundingSphere;
    const ox = centerWorld.x - origin.x,
      oy = centerWorld.y - origin.y,
      oz = centerWorld.z - origin.z;
    const ahead = ox * direction.x + oy * direction.y + oz * direction.z;
    if (ahead - radiusWorld > maxDistance) return undefined;
    const distSq = ox * ox + oy * oy + oz * oz,
      reach = radiusWorld * radiusWorld;
    if (distSq > reach && (ahead < 0 || distSq - ahead * ahead > reach))
      return undefined;
    // World AABB slab test rejects narrow walls/beams before matrix inversion (#766).
    const minW = bounds.boundingBox.minimumWorld,
      maxW = bounds.boundingBox.maximumWorld;
    let tmin = 0,
      tmax = maxDistance;
    for (let axis = 0; axis < 3; axis++) {
      const o = axis === 0 ? origin.x : axis === 1 ? origin.y : origin.z;
      const d =
        axis === 0 ? direction.x : axis === 1 ? direction.y : direction.z;
      const lo = axis === 0 ? minW.x : axis === 1 ? minW.y : minW.z;
      const hi = axis === 0 ? maxW.x : axis === 1 ? maxW.y : maxW.z;
      if (d === 0) {
        if (o < lo || o > hi) return undefined;
      } else {
        let t1 = (lo - o) / d,
          t2 = (hi - o) / d;
        if (t1 > t2) {
          const tmp = t1;
          t1 = t2;
          t2 = tmp;
        }
        if (t1 > tmin) tmin = t1;
        if (t2 < tmax) tmax = t2;
        if (tmin > tmax) return undefined;
      }
    }
    const world = mesh.computeWorldMatrix(false);
    let best = maxDistance;
    if (mesh.hasThinInstances)
      for (const copy of (mesh as Mesh).thinInstanceGetWorldMatrices()) {
        copy.multiplyToRef(world, placed);
        best = along(
          mesh,
          placed,
          direction,
          best,
          drawn ? drawnSide(mesh, placed) : 0,
        );
      }
    else
      best = along(
        mesh,
        world,
        direction,
        best,
        drawn ? drawnSide(mesh, world) : 0,
      );
    return best < maxDistance ? best : undefined;
  };
}
/** Whether a ray with a unit direction meets a mesh before `maxDistance`. */
export function createBlockedTest() {
  const distance = createDistanceTest();
  return (...way: Parameters<typeof distance>) =>
    distance(...way) !== undefined;
}
