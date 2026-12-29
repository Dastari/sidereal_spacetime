import type { Scene } from "@babylonjs/core/scene";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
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
  // Babylon hands the state of a parent down when it is switched or changed, so this one look also
  // leaves out all children of a hidden bank.
  const drawable = (mesh: AbstractMesh) =>
    mesh.isEnabled() &&
    mesh.isVisible &&
    mesh.visibility > 0 &&
    !mesh.isDisposed();
  /** No camera draws a mesh without a layer. It is an original whose batch stands in for it, or a shape for
   * the glow or a shadow, and those passes bring their own materials. */
  const drawn = (mesh: AbstractMesh) => mesh.layerMask !== 0 && drawable(mesh);
  let disposed = false,
    turn = 0;
  /** The mesh at each place in the list when it was last looked at closely. */
  const metAt: AbstractMesh[] = [];
  /** Meshes that are prepared even when hidden, nearly all for their instances, and the turn of the last time. */
  const owners = new Map<AbstractMesh, number>();
  const ownerList: AbstractMesh[] = [];
  const prepare = (owner: AbstractMesh) => {
    const prev = owners.get(owner);
    if (prev === turn) return;
    if (prev === undefined) ownerList.push(owner);
    owners.set(owner, turn);
    result.data[result.length++] = owner;
  };
  const candidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previous.call(scene);
    // A custom selector can have observable side effects even for hidden uses.
    if (disposed || !enabled() || typeof scene.customLODSelector === "function")
      return upstream;
    if (emitters.size > 0) emitters.clear();
    const systems = scene.particleSystems;
    for (let i = 0; i < systems.length; i++) {
      const system = systems[i];
      if (system.isStarted()) emitters.add(system.emitter);
    }
    result.length = 0;
    turn++;
    for (let i = 0; i < upstream.length; i++) {
      const mesh = upstream.data[i];
      // Zero masks belong to offscreen passes or originals drawn in a
      // batch. Explicit glow and shadow lists still visit their own meshes.
      if (drawn(mesh)) {
        // An instance reads the place and the shader of its owner, which is hidden as a rule.
        if (mesh.isAnInstance) prepare((mesh as InstancedMesh).sourceMesh);
        if (mesh.hasInstances || owners.has(mesh)) prepare(mesh);
        else result.data[result.length++] = mesh;
        continue;
      }
      if (
        (emitters.size > 0 && emitters.has(mesh)) ||
        mesh.actionManager?.hasSpecificTriggers2(12, 13)
      )
        prepare(mesh);
      else if (metAt[i] !== mesh || (i + turn) % HIDDEN_OWNER_EVERY === 0) {
        metAt[i] = mesh;
        if (mesh.hasInstances || mesh.hasThinInstances) prepare(mesh);
      }
    }
    metAt.length = upstream.length;
    result.data.length = result.length;
    // Else the glow or a shadow would still find the instances of the last picture that showed them.
    let write = 0;
    for (let i = 0; i < ownerList.length; i++) {
      const owner = ownerList[i];
      if (owner.isDisposed()) {
        owners.delete(owner);
        continue;
      }
      if (owners.get(owner) !== turn) owner._preActivate();
      ownerList[write++] = owner;
    }
    ownerList.length = write;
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
        if (drawn(mesh) || !isStaticMaterialUse(mesh))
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
        const vis = drawn(mesh);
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
      owners.clear();
      ownerList.length = 0;
      metAt.length =
        receivers.length =
        materialUses.length =
        materialVisible.length =
        materialEligible.length =
        materialScan.length =
          0;
    },
  };
}
