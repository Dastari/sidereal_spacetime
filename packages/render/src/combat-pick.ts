import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Ray } from "@babylonjs/core/Culling/ray";

// The deck batches keep triangles in placement order. A small block usually
// covers only one fixture, even when its parent spans the entire ship.
const blockSize = 3 * 64;
function bounds(p: ArrayLike<number>, indices: ArrayLike<number>) {
  const result = [];
  for (let start = 0; start < indices.length; start += blockSize) {
    const min = new Vector3(Infinity, Infinity, Infinity),
      max = new Vector3(-Infinity, -Infinity, -Infinity);
    const end = Math.min(indices.length, start + blockSize);
    for (let i = start; i < end; i++) {
      const j = indices[i] * 3;
      min.minimizeInPlaceFromFloats(p[j], p[j + 1], p[j + 2]);
      max.maximizeInPlaceFromFloats(p[j], p[j + 1], p[j + 2]);
    }
    result.push({ min, max, start, end });
  }
  return { p, indices, blocks: result };
}

const cache = new WeakMap<AbstractMesh, ReturnType<typeof bounds>>();
/** Prepare at batch assembly so entering combat pays no index construction cost. */
export function primeCombatPick(mesh: AbstractMesh) {
  if (mesh.getTotalIndices() < 1536) return;
  const positions = mesh.getVerticesData("position"),
    indices = mesh.getIndices();
  if (positions && indices) cache.set(mesh, bounds(positions, indices));
}
export function createCombatPicker(scene: Scene) {
  const inverse = Matrix.Identity(),
    local = Ray.Zero(),
    a = Vector3.Zero(),
    b = Vector3.Zero(),
    c = Vector3.Zero();
  return (ray: Ray, accepts: (mesh: AbstractMesh) => boolean) => {
    let nearest = ray.length;
    let picked: Vector3 | undefined;
    // Preserve Babylon picking for skinned characters, instances and other
    // dynamic content. Only accelerate the indexed ship assembly.
    const other = scene.pickWithRay(ray, (mesh) => {
      if (!accepts(mesh)) return false;
      if (
        !mesh.metadata?.authoredStudy ||
        mesh.hasThinInstances ||
        mesh.skeleton ||
        mesh.getTotalIndices() < 1536
      )
        return true;
      const world = mesh.getWorldMatrix();
      world.invertToRef(inverse);
      Ray.TransformToRef(ray, inverse, local);
      if (!local.intersectsBox(mesh.getBoundingInfo().boundingBox))
        return false;
      const p = mesh.getVerticesData("position"),
        idx = mesh.getIndices();
      if (!p || !idx) return true;
      let index = cache.get(mesh);
      // Accepted furnishing moves replace the batch's position buffer.
      if (index?.p !== p || index.indices !== idx) {
        index = bounds(p, idx);
        cache.set(mesh, index);
      }
      let t = Infinity;
      for (const block of index.blocks) {
        if (!local.intersectsBoxMinMax(block.min, block.max, 1e-5)) continue;
        for (let i = block.start; i < block.end; i += 3) {
          Vector3.FromArrayToRef(p, idx[i] * 3, a);
          Vector3.FromArrayToRef(p, idx[i + 1] * 3, b);
          Vector3.FromArrayToRef(p, idx[i + 2] * 3, c);
          const hit = local.intersectsTriangle(a, b, c);
          if (hit && hit.distance >= 0 && hit.distance < t) t = hit.distance;
        }
      }
      if (Number.isFinite(t)) {
        const point = Vector3.TransformCoordinates(
          local.origin.add(local.direction.scale(t)),
          world,
        );
        const distance = Vector3.Distance(ray.origin, point);
        if (distance < nearest) {
          nearest = distance;
          picked = point;
        }
      }
      return false;
    });
    return other?.hit && other.distance < nearest
      ? (other.pickedPoint ?? undefined)
      : picked;
  };
}
