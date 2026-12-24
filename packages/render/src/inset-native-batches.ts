import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import type { Material } from "@babylonjs/core/Materials/material";
import type { Scene } from "@babylonjs/core/scene";
import { transformAuthoredVertices } from "./structural-batches";
import { insetNativeMaterialKey } from "./inset-native-materials";
const controls = new WeakMap<AbstractMesh, (visibility: number) => void>();
export function applyInsetBatchedVisibility(
  mesh: AbstractMesh,
  visibility: number,
) {
  const control = controls.get(mesh);
  if (!control) return false;
  control(visibility);
  return true;
}

export interface InsetNativeBatchOptions {
  /** Allow static room meshes that do not carry `metadata.partId`. */
  allowUnidentified?: boolean;
  /** Name prefix for generated batch meshes. */
  namePrefix?: string;
  /** Skip registering a per-frame `onBeforeRenderObservable`; caller drives `update()`. */
  manualUpdate?: boolean;
}

function sourceGeometryOf(mesh: AbstractMesh): Mesh | undefined {
  if (mesh instanceof InstancedMesh)
    return mesh.hasThinInstances ? undefined : mesh.sourceMesh;
  if (mesh instanceof Mesh)
    return mesh.hasThinInstances || mesh.hasInstances ? undefined : mesh;
  return undefined;
}

/** True when `mesh` and every ancestor up to and including `stop` are locally enabled. */
function isEnabledWithin(mesh: AbstractMesh, stop: TransformNode): boolean {
  for (
    let node: {
      isEnabled(checkAncestors?: boolean): boolean;
      parent: unknown;
    } | null = mesh;
    node;
    node = node.parent as typeof node
  ) {
    if (!node.isEnabled(false)) return false;
    if (node === stop) return true;
  }
  return mesh.isEnabled();
}
/** Compatibility for historical thin-instance batches. New material batches use
 * metadata.trianglePlacements and the standard placementAtFace helper. */
export function insetPlacementAtThinInstance(
  mesh: Pick<Mesh, "metadata">,
  index: number,
): string | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return mesh.metadata?.thinInstancePartIds?.[index];
}
const supported = new Set([
  "position",
  "normal",
  "tangent",
  "uv",
  "uv2",
  "uv3",
  "uv4",
  "uv5",
  "uv6",
  "color",
]);
/** View-scoped exact opaque material batches. Authored channels are baked once
 * into ship-local coordinates; only index ranges change for visibility. Faded
 * placements use original separately sorted meshes/materials. Sources, UVs,
 * textures, collision and native files are never edited. */
export function createInsetNativeBatches(
  scene: Scene,
  parent: TransformNode,
  sources: readonly AbstractMesh[],
  options: InsetNativeBatchOptions = {},
) {
  if (sources.length > 32768 || parent.getScene() !== scene)
    throw Error("Inset batch scene or work budget invalid");
  const groups = new Map<string, { mesh: AbstractMesh; geom: Mesh }[]>(),
    materialKeys = new Map<Material, string>();
  const prefix = options.namePrefix ?? "inset-material-batch";
  for (const mesh of sources) {
    const geom = sourceGeometryOf(mesh);
    const material = mesh.material ?? geom?.material ?? null;
    if (
      !geom ||
      mesh.getScene() !== scene ||
      !mesh.parent ||
      geom.skeleton ||
      geom.morphTargetManager ||
      !geom.geometry ||
      !geom.getTotalIndices() ||
      geom.subMeshes.length !== 1 ||
      !material ||
      material.getClassName() === "MultiMaterial" ||
      mesh.visibility !== 1 ||
      !mesh.isVisible ||
      mesh.billboardMode ||
      mesh.scaling.x * mesh.scaling.y * mesh.scaling.z <= 0 ||
      geom.hasVertexAlpha ||
      (!options.allowUnidentified && !mesh.metadata?.partId) ||
      mesh.metadata?.hullDecal ||
      mesh.metadata?.decal ||
      mesh.alphaIndex !== Number.MAX_VALUE ||
      material.needAlphaBlendingForMesh(geom) ||
      material.needAlphaTestingForMesh(geom) ||
      material.zOffset !== 0 ||
      material.zOffsetUnits !== 0 ||
      material.disableDepthWrite ||
      material.stencil.enabled ||
      geom.getVerticesDataKinds().some((k) => !supported.has(k))
    )
      continue;
    let materialKey = materialKeys.get(material);
    if (!materialKey) {
      materialKey = insetNativeMaterialKey(material);
      materialKeys.set(material, materialKey);
    }
    const seePlayer =
      mesh.metadata?.seePlayer ?? geom.metadata?.seePlayer ?? null;
    const key = JSON.stringify([
      materialKey,
      mesh.metadata?.role ?? geom.metadata?.role ?? null,
      seePlayer,
      geom.sideOrientation,
      mesh.renderingGroupId,
      mesh.layerMask,
      mesh.receiveShadows,
      geom.useVertexColors,
      mesh.isPickable,
      geom.getVerticesDataKinds().sort(),
    ]);
    const group = groups.get(key) ?? [];
    group.push({ mesh, geom });
    groups.set(key, group);
  }
  const meshes: Mesh[] = [],
    accepted: AbstractMesh[] = [];
  const batches: {
    mesh: Mesh;
    members: {
      mesh: AbstractMesh;
      partId: string;
      start: number;
      count: number;
    }[];
    indices: Uint32Array;
    buffer: Uint32Array;
    last: string;
  }[] = [];
  let disposed = false,
    vertexBudget = 0;
  try {
    parent.computeWorldMatrix(true);
    const inverse = Matrix.Invert(parent.getWorldMatrix());
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const vertices = group.reduce((n, g) => n + g.geom.getTotalVertices(), 0);
      if (
        vertices > 1_000_000 ||
        vertexBudget + vertices > 4_000_000 ||
        (!scene.getEngine().getCaps().uintIndices && vertices > 65535)
      )
        continue;
      const matrices = group.map(({ mesh }) =>
        mesh.computeWorldMatrix(true).multiply(inverse),
      );
      if (
        matrices.some(
          (m) => !Number.isFinite(m.determinant()) || m.determinant() <= 1e-12,
        )
      )
        continue;
      const data = group.map(({ geom }, i) => {
        const d = VertexData.ExtractFromMesh(geom, true, true);
        transformAuthoredVertices(d, matrices[i]);
        return d;
      });
      let start = 0;
      const members = group.map(({ mesh }, i) => {
        const member = {
          mesh,
          partId: mesh.metadata?.partId ? String(mesh.metadata.partId) : "",
          start,
          count: data[i].indices!.length,
        };
        start += member.count;
        return member;
      });
      const combined = data[0];
      combined.merge(data.slice(1), true, true);
      const { mesh: source, geom: sourceGeom } = group[0];
      const batch = new Mesh(`${prefix}--${source.name}`, scene);
      meshes.push(batch);
      combined.applyToMesh(batch);
      batch.parent = parent;
      const indices = Uint32Array.from(combined.indices!);
      batch.setIndices(indices, null, true);
      batch.material = source.material ?? sourceGeom.material;
      batch.sideOrientation = sourceGeom.sideOrientation;
      batch.renderingGroupId = source.renderingGroupId;
      batch.layerMask = source.layerMask;
      batch.receiveShadows = source.receiveShadows;
      batch.useVertexColors = sourceGeom.useVertexColors;
      batch.hasVertexAlpha = sourceGeom.hasVertexAlpha;
      batch.isPickable = source.isPickable;
      batch.isVisible = true;
      const seePlayer =
        source.metadata?.seePlayer ?? sourceGeom.metadata?.seePlayer;
      batch.metadata = {
        role: source.metadata?.role ?? sourceGeom.metadata?.role,
        ...(seePlayer !== undefined ? { seePlayer } : {}),
        nativeBatch: true,
        physicalQualification: "unqualified",
        trianglePlacements: [],
        nativeKeys: [
          ...new Set(group.map(({ mesh }) => mesh.metadata?.nativeKey)),
        ],
      };
      for (const { mesh } of members) {
        accepted.push(mesh);
        mesh.isVisible = false;
        controls.set(mesh, (visibility) => {
          const v =
            visibility >= 0.995 ? 1 : visibility <= 0.005 ? 0 : visibility;
          mesh.visibility = v;
          mesh.setEnabled(v > 0);
          mesh.isVisible = v > 0 && v < 1;
        });
      }
      batches.push({
        mesh: batch,
        members,
        indices,
        buffer: new Uint32Array(indices.length),
        last: "uninitialized",
      });
      vertexBudget += vertices;
    }
    const update = () => {
      if (disposed) return;
      for (const batch of batches) {
        if (batch.mesh.isDisposed()) continue;
        const active = batch.members.filter(
          (m) =>
            !m.mesh.isDisposed() &&
            isEnabledWithin(m.mesh, parent) &&
            m.mesh.visibility === 1,
        );
        const key = active.map((m) => m.mesh.uniqueId).join(",");
        if (key === batch.last) continue;
        batch.last = key;
        let offset = 0;
        const placements: {
          start: number;
          count: number;
          placementId: string;
        }[] = [];
        for (const m of active) {
          batch.buffer.set(
            batch.indices.subarray(m.start, m.start + m.count),
            offset,
          );
          if (m.partId)
            placements.push({
              start: offset / 3,
              count: m.count / 3,
              placementId: m.partId,
            });
          offset += m.count;
        }
        batch.mesh.metadata.trianglePlacements = placements;
        batch.mesh.setEnabled(offset > 0);
        if (offset)
          batch.mesh.updateIndices(batch.buffer.subarray(0, offset), 0, false);
      }
    };
    update();
    const observer = options.manualUpdate
      ? null
      : scene.onBeforeRenderObservable.add(update);
    return {
      meshes,
      update,
      metrics: {
        fallbackMeshes: accepted.length,
        batchMeshes: meshes.length,
        unbatchedMeshes: sources.length - accepted.length,
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        if (observer) scene.onBeforeRenderObservable.remove(observer);
        for (const mesh of accepted) {
          controls.delete(mesh);
          if (!mesh.isDisposed()) mesh.isVisible = true;
        }
        for (const mesh of meshes) mesh.dispose(false, false);
      },
    };
  } catch {
    for (const mesh of accepted) {
      controls.delete(mesh);
      if (!mesh.isDisposed()) mesh.isVisible = true;
    }
    for (const mesh of meshes) mesh.dispose(false, false);
    // Unsupported batching cannot replace working native rendering with a failure.
    return {
      meshes: [] as Mesh[],
      update() {},
      metrics: {
        fallbackMeshes: 0,
        batchMeshes: 0,
        unbatchedMeshes: sources.length,
      },
      dispose() {},
    };
  }
}
