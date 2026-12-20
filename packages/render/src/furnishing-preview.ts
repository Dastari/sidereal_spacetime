import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { ObjectOutline } from "./object-outline";
import type { Scene } from "@babylonjs/core/scene";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";

import { Ray } from "@babylonjs/core/Culling/ray";
import type { FurnishingOverride } from "@sidereal/content/wayfarer-furnishings";
import { FURNISHING_DEFAULT } from "@sidereal/content/wayfarer-furnishings";
import { furnishingSources } from "./furnishing-source";
import { prefabOrigin } from "@sidereal/content/ship-prefab";
import type { PrefabShipBinding } from "./prefab-ship-interaction";
import { setMeshRole } from "./mesh-roles";
import { withGlowPreviewIndexPatch } from "./ship-glow-occluders";

/** Extract just the selected authored ranges. Restore the immutable batch on cancel/disposal. */
export function createFurnishingPreview(
  scene: Scene,
  canvas: HTMLCanvasElement,
  shipRoot: TransformNode,
  binding: PrefabShipBinding,
  invalidate: () => void,
  outline: ObjectOutline["preview"],
) {
  const origin = prefabOrigin(binding.doc);
  let selected: string | undefined;
  const sources = furnishingSources(binding.doc, binding.catalog);
  const sourceById = new Map(sources.map((o) => [o.object, o]));
  let pivot: TransformNode | undefined;
  let ghosts: Mesh[] = [];
  let restore: (() => void)[] = [];
  let baseline = FURNISHING_DEFAULT;
  const scratchVec = new Vector3();
  const clear = () => {
    if (!pivot) return;
    outline();
    for (const restoreBatch of restore) restoreBatch();
    restore = [];
    for (const ghost of ghosts) ghost.dispose(false, false);
    ghosts = [];
    pivot?.dispose();
    pivot = undefined;
    selected = undefined;
    invalidate();
  };
  const ray = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect(),
      engine = scene.getEngine();
    if (!scene.activeCamera || rect.width <= 0 || rect.height <= 0) return;
    return scene.createPickingRay(
      ((clientX - rect.left) / rect.width) *
        engine.getRenderWidth() *
        engine.getHardwareScalingLevel(),
      ((clientY - rect.top) / rect.height) *
        engine.getRenderHeight() *
        engine.getHardwareScalingLevel(),
      Matrix.Identity(),
      scene.activeCamera,
    );
  };
  const localRay = (x: number, y: number) => {
    const world = ray(x, y);
    if (!world) return;
    return Ray.Transform(
      world,
      Matrix.Invert(shipRoot.computeWorldMatrix(true)),
    );
  };
  const begin = (id: string) => {
    if (selected === id) return true;
    clear();
    const source = sourceById.get(id);
    if (!source) return false;
    baseline = binding.furnishings?.[id] ?? FURNISHING_DEFAULT;
    const center = new Vector3(
      -((source.min[1] + source.max[1]) / 2 + baseline.dy - origin[1]),
      0,
      -((source.min[0] + source.max[0]) / 2 + baseline.dx - origin[0]),
    );
    pivot = new TransformNode("furnishing-placement-preview", scene);
    pivot.parent = shipRoot;
    const invShipRoot = Matrix.Invert(shipRoot.computeWorldMatrix(true));
    const layer = scene.effectLayers?.find(
      (layer) => layer.name === "prefab-ship-glow",
    ) as GlowLayer | undefined;
    const candidateMeshes = shipRoot.getChildMeshes(false);
    for (let mi = 0; mi < candidateMeshes.length; mi++) {
      const mesh = candidateMeshes[mi];
      if (!(mesh instanceof Mesh)) continue;
      const ranges = (mesh.metadata?.authoredStudy?.placementRanges ?? []) as {
        object: string;
        indexStart: number;
        indexCount: number;
      }[];
      if (!ranges.length) continue;
      let owned:
        | { object: string; indexStart: number; indexCount: number }[]
        | undefined;
      for (let ri = 0; ri < ranges.length; ri++) {
        if (ranges[ri].object === id) {
          owned ??= [];
          owned.push(ranges[ri]);
        }
      }
      if (!owned) continue;
      const original = mesh.getIndices();
      if (!original) continue;
      const hidden =
        original instanceof Uint16Array
          ? new Uint16Array(original)
          : new Uint32Array(original);
      const toRoot = mesh.computeWorldMatrix(true).multiply(invShipRoot);
      const vertices = new Map<number, number>();
      let totalIndices = 0;
      for (let oi = 0; oi < owned.length; oi++)
        totalIndices += owned[oi].indexCount;
      const nextIndices = new Uint32Array(totalIndices);
      let cursor = 0;
      for (let oi = 0; oi < owned.length; oi++) {
        const r = owned[oi];
        const anchor = original[r.indexStart];
        const end = r.indexStart + r.indexCount;
        for (let i = r.indexStart; i < end; i++) {
          const v = original[i];
          let mapped = vertices.get(v);
          if (mapped === undefined) {
            mapped = vertices.size;
            vertices.set(v, mapped);
          }
          nextIndices[cursor++] = mapped;
          hidden[i] = anchor;
        }
      }
      const vertexOrder = new Uint32Array(vertices.size);
      let vi = 0;
      for (const index of vertices.keys()) vertexOrder[vi++] = index;
      const data = new VertexData();
      data.indices = nextIndices;
      for (const [kind, size, field] of [
        [VertexBuffer.PositionKind, 3, "positions"],
        [VertexBuffer.NormalKind, 3, "normals"],
        [VertexBuffer.UVKind, 2, "uvs"],
        [VertexBuffer.UV2Kind, 2, "uvs2"],
        [VertexBuffer.ColorKind, 4, "colors"],
        [VertexBuffer.TangentKind, 4, "tangents"],
      ] as const) {
        // Read-only slice extraction: avoid copying the full merged ship vertex buffer.
        const values = mesh.getVerticesData(kind, false, false);
        if (!values) continue;
        const next = new Float32Array(vertexOrder.length * size);
        if (field === "positions") {
          for (let i = 0; i < vertexOrder.length; i++) {
            const base = vertexOrder[i] * 3;
            Vector3.TransformCoordinatesFromFloatsToRef(
              values[base],
              values[base + 1],
              values[base + 2],
              toRoot,
              scratchVec,
            );
            const out = i * 3;
            next[out] = scratchVec.x - center.x;
            next[out + 1] = scratchVec.y - center.y;
            next[out + 2] = scratchVec.z - center.z;
          }
        } else if (field === "normals" || field === "tangents") {
          for (let i = 0; i < vertexOrder.length; i++) {
            const base = vertexOrder[i] * size;
            Vector3.TransformNormalFromFloatsToRef(
              values[base],
              values[base + 1],
              values[base + 2],
              toRoot,
              scratchVec,
            );
            scratchVec.normalize();
            const out = i * size;
            next[out] = scratchVec.x;
            next[out + 1] = scratchVec.y;
            next[out + 2] = scratchVec.z;
            if (size === 4) next[out + 3] = values[base + 3];
          }
        } else {
          for (let i = 0; i < vertexOrder.length; i++) {
            const base = vertexOrder[i] * size;
            const out = i * size;
            for (let k = 0; k < size; k++) next[out + k] = values[base + k];
          }
        }
        data[field] = next;
      }
      const ghost = new Mesh(
        `furnishing-preview:${id}:${ghosts.length}`,
        scene,
      );
      data.applyToMesh(ghost);
      ghost.parent = pivot;
      ghost.material = mesh.material;
      ghost.sideOrientation = mesh.sideOrientation;
      ghost.receiveShadows = true;
      ghost.layerMask = mesh.layerMask;

      setMeshRole(ghost, "effect");
      // Retain the mutable preview's material/occluder policy while letting the
      // Equipment diagnostic suppress its extracted furniture geometry.
      ghost.metadata = { ...ghost.metadata, debugEquipment: true };
      ghosts.push(ghost);
      for (const light of scene.lights) {
        for (const field of ["includedOnlyMeshes", "excludedMeshes"] as const) {
          if (light[field].includes(mesh)) {
            // Babylon wraps includedOnlyMeshes.push/splice and both setters
            // with a scan of every scene mesh. The source remains in the list,
            // so adding this one receiver cannot change any other receiver.
            Array.prototype.push.call(light[field], ghost);
            restore.push(() => {
              const list = light[field],
                index = list.indexOf(ghost);
              if (index >= 0) Array.prototype.splice.call(list, index, 1);
            });
          }
        }
        const shadow = light.getShadowGenerator()?.getShadowMap();
        if (shadow?.renderList?.includes(mesh)) {
          shadow.renderList.push(ghost);
          restore.push(() => {
            if (shadow.renderList)
              shadow.renderList = shadow.renderList.filter((m) => m !== ghost);
          });
        }
      }
      ghost._resyncLightSources();
      // The ship layer has an explicit emitter list; retain the selected emitter's grading.
      if (layer?.hasMesh(mesh)) {
        layer.addIncludedOnlyMesh(ghost);
        restore.push(() => layer.removeIncludedOnlyMesh(ghost));
      }
      withGlowPreviewIndexPatch(mesh, id, true, () => {
        mesh.setIndices(hidden, null, true);
      });
      restore.push(() => {
        if (!mesh.isDisposed()) {
          withGlowPreviewIndexPatch(mesh, id, false, () => {
            mesh.updateIndices(original);
          });
        }
      });
    }
    if (!ghosts.length) {
      clear();
      return false;
    }
    const suffix = `:${id}`;
    const childNodes = shipRoot.getChildTransformNodes(false);
    for (let ni = 0; ni < childNodes.length; ni++) {
      const node = childNodes[ni];
      if (
        !node.name.startsWith("asset-lighting:") ||
        !node.name.endsWith(suffix)
      )
        continue;
      const parent = node.parent,
        position = node.position.clone(),
        scaling = node.scaling.clone(),
        rotation = node.rotation.clone(),
        quaternion = node.rotationQuaternion?.clone();
      const toRoot = node.computeWorldMatrix(true).multiply(invShipRoot);
      const localPosition = Vector3.Zero(),
        localScale = Vector3.One(),
        localRotation = Quaternion.Identity();
      toRoot.decompose(localScale, localRotation, localPosition);
      node.parent = pivot;
      node.position.copyFrom(localPosition.subtract(center));
      node.scaling.copyFrom(localScale);
      node.rotationQuaternion = localRotation;
      restore.push(() => {
        if (node.isDisposed()) return;
        node.parent = parent;
        node.position.copyFrom(position);
        node.scaling.copyFrom(scaling);
        node.rotation.copyFrom(rotation);
        node.rotationQuaternion = quaternion ?? null;
      });
    }
    selected = id;
    invalidate();
    return true;
  };
  return {
    clear,
    dispose: clear,
    get active() {
      return !!selected;
    },
    show(id: string, pose: FurnishingOverride, valid = true) {
      if (!begin(id) || !pivot) return false;
      const source = sourceById.get(id)!;
      pivot.position.set(
        -((source.min[1] + source.max[1]) / 2 + pose.dy - origin[1]),
        (pose.lift ?? 0) - (baseline.lift ?? 0),
        -((source.min[0] + source.max[0]) / 2 + pose.dx - origin[0]),
      );
      pivot.rotation.y = pose.yaw - baseline.yaw;
      outline(ghosts, valid);
      return true;
    },
    pick(x: number, y: number) {
      const world = ray(x, y);
      return (
        !!world &&
        !!scene.pickWithRay(world, (m) => ghosts.includes(m as Mesh))?.hit
      );
    },
    ray(x: number, y: number) {
      const r = localRay(x, y);
      if (!r) return;
      return {
        origin: [
          -r.origin.z + origin[0],
          -r.origin.x + origin[1],
          r.origin.y,
        ] as [number, number, number],
        direction: [-r.direction.z, -r.direction.x, r.direction.y] as [
          number,
          number,
          number,
        ],
      };
    },
  };
}
