import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  FURNISHING_DEFAULT,
  readFurnishingOverrides,
  WAYFARER_MOVABLE_FURNISHINGS,
  type FurnishingOverride,
} from "@sidereal/content/wayfarer-furnishings";
import { furnishingSources } from "./furnishing-source";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import type { PrefabShipBinding } from "./prefab-ship-interaction";

export interface AcceptedFurnishings {
  instanceId: string;
  revision: bigint;
  json: string;
}
type Range = { object: string; indexStart: number; indexCount: number };
const kinds = [
  VertexBuffer.PositionKind,
  VertexBuffer.NormalKind,
  VertexBuffer.TangentKind,
];
const sameGeometry = (a: FurnishingOverride, b: FurnishingOverride) =>
  (a.lift ?? 0) === (b.lift ?? 0) &&
  a.dx === b.dx &&
  a.dy === b.dy &&
  a.yaw === b.yaw &&
  a.deleted === b.deleted;

/** Accepted overlays change the existing source batches, never the world or asset loader.
 * Keep an immutable loaded baseline so repeated rotations cannot accumulate mesh drift. */
export function createAcceptedFurnishings(
  scene: Scene,
  shipRoot: TransformNode,
  binding: PrefabShipBinding,
  initial: AcceptedFurnishings,
  beforeChange: () => void,
  invalidate: (meshes: readonly Mesh[]) => void,
) {
  const sources = furnishingSources(binding.doc, binding.catalog);
  const sourceById = new Map(sources.map((s) => [s.object, s]));
  let revision = initial.revision;
  const baseline = binding.furnishings ?? {};
  const origin = prefabOrigin(binding.doc);
  let batches:
    | {
        mesh: Mesh;
        ranges: Range[];
        indices: Uint16Array | Uint32Array;
        values: Map<string, Float32Array>;
        toRoot: Matrix;
      }[]
    | undefined;
  let lamps: {
    node: TransformNode;
    id: string;
    toRoot: Matrix;
    enabled: boolean;
  }[] = [];
  const scratchVec = new Vector3();
  const capture = () => {
    if (batches) return;
    const invShipRoot = Matrix.Invert(shipRoot.computeWorldMatrix(true));
    batches = [];
    const childMeshes = shipRoot.getChildMeshes(false);
    for (let mi = 0; mi < childMeshes.length; mi++) {
      const mesh = childMeshes[mi];
      if (!(mesh instanceof Mesh)) continue;
      const allRanges = (mesh.metadata?.authoredStudy?.placementRanges ??
        []) as Range[];
      if (!allRanges.length) continue;
      const ranges = allRanges.filter((r) => sourceById.has(r.object));
      const indices = mesh.getIndices();
      if (!ranges.length || !indices) continue;
      const values = new Map<string, Float32Array>();
      for (let ki = 0; ki < kinds.length; ki++) {
        const kind = kinds[ki];
        const data = mesh.getVerticesData(kind, false, false);
        if (data) values.set(kind, Float32Array.from(data));
      }
      batches.push({
        mesh,
        ranges,
        indices:
          indices instanceof Uint16Array
            ? new Uint16Array(indices)
            : new Uint32Array(indices),
        values,
        toRoot: mesh.computeWorldMatrix(true).multiply(invShipRoot),
      });
    }
    lamps = [];
    const childNodes = shipRoot.getChildTransformNodes(false);
    for (let ni = 0; ni < childNodes.length; ni++) {
      const node = childNodes[ni];
      if (!node.name.startsWith("asset-lighting:")) continue;
      const id = node.name.slice(node.name.lastIndexOf(":") + 1);
      if (!WAYFARER_MOVABLE_FURNISHINGS.has(id)) continue;
      lamps.push({
        node,
        id,
        toRoot: node.computeWorldMatrix(true).multiply(invShipRoot),
        enabled: node.isEnabled(false),
      });
    }
  };
  const transform = (id: string, pose: FurnishingOverride) => {
    const source = sourceById.get(id)!;
    const loaded = baseline[id] ?? FURNISHING_DEFAULT;
    const x = (source.min[0] + source.max[0]) / 2 - origin[0];
    const y = (source.min[1] + source.max[1]) / 2 - origin[1];
    return Matrix.Translation(y + loaded.dy, -(loaded.lift ?? 0), x + loaded.dx)
      .multiply(Matrix.RotationY(pose.yaw - loaded.yaw))
      .multiply(Matrix.Translation(-y - pose.dy, pose.lift ?? 0, -x - pose.dx));
  };
  return {
    apply(next: AcceptedFurnishings): boolean {
      if (next.instanceId !== initial.instanceId || next.revision <= revision)
        return false;
      const furnishings = readFurnishingOverrides(next.json);
      const changed = new Set(
        [
          ...new Set([
            ...Object.keys(binding.furnishings ?? {}),
            ...Object.keys(furnishings),
          ]),
        ].filter(
          (id) =>
            !sameGeometry(
              binding.furnishings?.[id] ?? FURNISHING_DEFAULT,
              furnishings[id] ?? FURNISHING_DEFAULT,
            ),
        ),
      );
      // A drag owns temporary hidden indices and reparented lights. Restore it first,
      // before taking the baseline or applying accepted geometry; later clear is harmless.
      beforeChange();
      if (changed.size) {
        capture();
        const touched: Mesh[] = [];
        for (const batch of batches!) {
          const owned = batch.ranges.filter((r) => changed.has(r.object));
          if (!owned.length || batch.mesh.isDisposed()) continue;
          const rawIndices = batch.mesh.getIndices()!;
          const indices =
            rawIndices instanceof Uint16Array
              ? new Uint16Array(rawIndices)
              : new Uint32Array(rawIndices);
          const values = new Map<string, Float32Array>();
          for (let ki = 0; ki < kinds.length; ki++) {
            const kind = kinds[ki];
            const data = batch.mesh.getVerticesData(kind, false, false);
            if (data) values.set(kind, Float32Array.from(data));
          }
          const invToRoot = Matrix.Invert(batch.toRoot);
          for (const range of owned) {
            const pose = furnishings[range.object] ?? FURNISHING_DEFAULT;
            const vertices = new Set<number>();
            const anchor = batch.indices[range.indexStart];
            const end = range.indexStart + range.indexCount;
            for (let i = range.indexStart; i < end; i++) {
              const v = batch.indices[i];
              vertices.add(v);
              indices[i] = pose.deleted ? anchor : v;
            }
            const matrix = batch.toRoot
              .multiply(transform(range.object, pose))
              .multiply(invToRoot);
            for (const [kind, data] of values) {
              const original = batch.values.get(kind)!;
              const size = kind === VertexBuffer.TangentKind ? 4 : 3;
              if (kind === VertexBuffer.PositionKind) {
                for (const v of vertices) {
                  const base = v * 3;
                  Vector3.TransformCoordinatesFromFloatsToRef(
                    original[base],
                    original[base + 1],
                    original[base + 2],
                    matrix,
                    scratchVec,
                  );
                  data[base] = scratchVec.x;
                  data[base + 1] = scratchVec.y;
                  data[base + 2] = scratchVec.z;
                }
              } else {
                for (const v of vertices) {
                  const base = v * size;
                  Vector3.TransformNormalFromFloatsToRef(
                    original[base],
                    original[base + 1],
                    original[base + 2],
                    matrix,
                    scratchVec,
                  );
                  scratchVec.normalize();
                  data[base] = scratchVec.x;
                  data[base + 1] = scratchVec.y;
                  data[base + 2] = scratchVec.z;
                }
              }
            }
          }
          for (const [kind, data] of values)
            batch.mesh.setVerticesData(
              kind,
              data,
              true,
              kind === VertexBuffer.TangentKind ? 4 : 3,
            );
          batch.mesh.setIndices(indices, null, true);
          batch.mesh.refreshBoundingInfo();
          touched.push(batch.mesh);
        }
        for (const { node, id, toRoot, enabled } of lamps) {
          if (!changed.has(id) || node.isDisposed()) continue;
          const pose = furnishings[id] ?? FURNISHING_DEFAULT;
          const parentToRoot = node.parent
            ? node.parent
                .getWorldMatrix()
                .multiply(Matrix.Invert(shipRoot.computeWorldMatrix(true)))
            : Matrix.Invert(shipRoot.computeWorldMatrix(true));
          const matrix = toRoot
            .multiply(transform(id, pose))
            .multiply(Matrix.Invert(parentToRoot));
          const rotation = Quaternion.Identity();
          matrix.decompose(node.scaling, rotation, node.position);
          node.rotationQuaternion = rotation;
          node.setEnabled(enabled && !pose.deleted);
          node.computeWorldMatrix(true);
        }
        invalidate(touched);
      }
      binding.furnishings = furnishings;
      revision = next.revision;
      return true;
    },
  };
}
