import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { isStaticMaterialUse } from "./static-material-freeze";

export type MaterialUseScan = {
  readonly meshes: readonly AbstractMesh[];
  readonly visible: readonly boolean[];
  readonly eligible: readonly boolean[];
  readonly length: number;
};

/** Cheap admission before Babylon's readiness, world/bounds and LOD work.
 * Membership stays live: hidden banks return on their first visible frame.
 * Explicit shadow/glow/transmission lists and the scene graph are untouched. */
export function createDrawMeshCandidates(
  scene: Scene,
  enabled: () => boolean = () => true,
) {
  const previous = scene.getActiveMeshCandidates;
  const result = { data: [] as AbstractMesh[], length: 0 };
  const emitters = new Set<unknown>();
  const receivers: AbstractMesh[] = [],
    materialUses: AbstractMesh[] = [],
    materialVisible: boolean[] = [],
    materialEligible: boolean[] = [];
  const materialScan = {
    meshes: materialUses,
    visible: materialVisible,
    eligible: materialEligible,
    length: 0,
  };
  // Babylon propagates the effective enabled state on setEnabled and
  // reparenting. Reading it also skips children of a hidden bank in O(1).
  const drawable = (mesh: AbstractMesh) =>
    mesh.isEnabled() &&
    mesh.isVisible &&
    mesh.visibility > 0 &&
    !mesh.isDisposed();
  let disposed = false;
  const candidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previous.call(scene);
    // A custom selector can have observable side effects even for hidden uses.
    if (disposed || !enabled() || typeof scene.customLODSelector === "function")
      return upstream;
    emitters.clear();
    for (const system of scene.particleSystems)
      if (system.isStarted()) emitters.add(system.emitter);
    result.length = 0;
    for (let i = 0; i < upstream.length; i++) {
      const mesh = upstream.data[i];
      if (
        // Zero masks belong to offscreen passes or originals drawn in a
        // batch. Explicit glow and shadow lists still visit their own meshes.
        (mesh.layerMask !== 0 && drawable(mesh)) ||
        // Hidden shader owners still reset their hardware instance batches.
        mesh.hasInstances ||
        mesh.hasThinInstances ||
        (emitters.size > 0 && emitters.has(mesh)) ||
        mesh.actionManager?.hasSpecificTriggers2(12, 13)
      )
        result.data[result.length++] = mesh;
    }
    result.data.length = result.length;
    return result;
  };
  scene.getActiveMeshCandidates = candidates;
  return {
    // Scene membership and visibility are directly mutable Babylon APIs. Keep
    // this cheap walk live; only admitted uses reach per-material/light work.
    // Re-read at each consumer's boundary so scene animation cannot delay a
    // returning mesh by a frame. Buffers belong to separate consumers.
    receivers() {
      if (!enabled()) return scene.meshes;
      // Written over, not emptied: an emptied list gives its memory back.
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (drawable(mesh)) receivers[len++] = mesh;
      }
      receivers.length = len;
      return receivers;
    },
    materialUses() {
      if (!enabled()) return scene.meshes;
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (drawable(mesh) || !isStaticMaterialUse(mesh))
          materialUses[len++] = mesh;
      }
      materialUses.length = len;
      return materialUses;
    },
    /** `hidden`: also the hidden uses that keep a shared material live. */
    materialUseScan(hidden = true): MaterialUseScan | undefined {
      if (!enabled()) return undefined;
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const vis = drawable(mesh);
        if (!vis && !hidden) continue;
        const elig = isStaticMaterialUse(mesh);
        if (vis || !elig) {
          materialUses[len] = mesh;
          materialVisible[len] = vis;
          materialEligible[len] = elig;
          len++;
        }
      }
      materialUses.length = len;
      materialVisible.length = len;
      materialEligible.length = len;
      materialScan.length = len;
      return materialScan;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (scene.getActiveMeshCandidates === candidates)
        scene.getActiveMeshCandidates = previous;
      result.data.length = result.length = 0;
      emitters.clear();
      receivers.length =
        materialUses.length =
        materialVisible.length =
        materialEligible.length =
        materialScan.length =
          0;
    },
  };
}
