import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { isStaticMaterialUse } from "./static-material-freeze";

export type MaterialUseScan = {
  readonly meshes: readonly AbstractMesh[];
  readonly visible: readonly boolean[];
  readonly eligible: readonly boolean[];
  readonly length: number;
};

/** Pictures after which a hidden owner of instances is visited again although none of them is shown. Its shader
 * is then ready when they come back. The owners take turns, so that no picture has to visit many. */
const HIDDEN_OWNER_EVERY = 32;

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
  /** Positive in the pass where it was found on, negative where off. Emptying
   * the map would make it anew three times in every frame. */
  const parentEnabled = new Map<unknown, number>();
  let pass = 0;
  let lastParent: unknown = null;
  let lastParentEnabled = true;
  const isParentEnabled = (parent: AbstractMesh["parent"]): boolean => {
    if (!parent) return true;
    if (parent === lastParent) return lastParentEnabled;
    const found = parentEnabled.get(parent);
    let on = found === pass;
    if (!on && found !== -pass) {
      on = parent.isEnabled();
      parentEnabled.set(parent, on ? pass : -pass);
    }
    lastParent = parent;
    lastParentEnabled = on;
    return on;
  };
  const resetParentCache = () => {
    // Now and then, so that it does not keep what has left the scene.
    if (++pass % 1000 === 0) parentEnabled.clear();
    lastParent = null;
    lastParentEnabled = true;
  };
  const drawable = (mesh: AbstractMesh) =>
    mesh.isEnabled(false) &&
    mesh.isVisible &&
    isParentEnabled(mesh.parent) &&
    mesh.visibility > 0 &&
    !mesh.isDisposed();
  let disposed = false,
    turn = 0;
  /** An instance reads the place and the shader of its owner, so the owner stays as long as one is shown. */
  const instanceShown = (mesh: AbstractMesh) => {
    const { instances } = mesh as Mesh;
    for (let i = 0; i < instances.length; i++)
      if (instances[i].layerMask !== 0 && drawable(instances[i])) return true;
    return false;
  };
  const candidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previous.call(scene);
    // A custom selector can have observable side effects even for hidden uses.
    if (disposed || !enabled() || typeof scene.customLODSelector === "function")
      return upstream;
    resetParentCache();
    emitters.clear();
    for (const system of scene.particleSystems)
      if (system.isStarted()) emitters.add(system.emitter);
    result.length = 0;
    turn++;
    for (let i = 0; i < upstream.length; i++) {
      const mesh = upstream.data[i];
      if (
        // Zero masks belong to offscreen passes or originals drawn in a
        // batch. Explicit glow and shadow lists still visit their own meshes.
        (mesh.layerMask !== 0 && drawable(mesh)) ||
        emitters.has(mesh) ||
        mesh.actionManager?.hasSpecificTriggers2(12, 13)
      )
        result.data[result.length++] = mesh;
      else if (mesh.hasInstances || mesh.hasThinInstances) {
        if (
          (mesh.uniqueId + turn) % HIDDEN_OWNER_EVERY === 0 ||
          (mesh.hasInstances && instanceShown(mesh))
        )
          result.data[result.length++] = mesh;
        // Else the glow or a shadow would still find the instances of the last picture that showed them.
        else mesh._preActivate();
      }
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
      resetParentCache();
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
      resetParentCache();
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
      resetParentCache();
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
      parentEnabled.clear();
      receivers.length =
        materialUses.length =
        materialVisible.length =
        materialEligible.length =
        materialScan.length =
          0;
    },
  };
}
