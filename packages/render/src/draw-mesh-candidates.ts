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
  // Most meshes hang on something that is off. One look at the mesh and one at a short list says so: each
  // place in the scene's list remembers the parent it had and the parent's place in the list of all parents.
  const parents = new Map<unknown, number>(),
    parentAt: unknown[] = [],
    slotAt: number[] = [];
  /** For each parent: positive in the pass where it was found on, negative where off. */
  const found: number[] = [];
  let pass = 0;
  const parentOn = (mesh: AbstractMesh, i: number): boolean => {
    const { parent } = mesh;
    if (!parent) return true;
    let slot = slotAt[i];
    if (parentAt[i] !== parent) {
      slot = parents.get(parent) ?? parents.size;
      if (slot === parents.size) {
        parents.set(parent, slot);
        found[slot] = 0;
      }
      parentAt[i] = parent;
      slotAt[i] = slot;
    }
    const state = found[slot];
    if (state === pass) return true;
    if (state === -pass) return false;
    const on = parent.isEnabled();
    found[slot] = on ? pass : -pass;
    return on;
  };
  const nextPass = () => {
    // Now and then, so that it does not keep what has left the scene.
    if (++pass % 1000) return;
    parents.clear();
    parentAt.length = slotAt.length = found.length = 0;
  };
  const drawable = (mesh: AbstractMesh, i: number) =>
    parentOn(mesh, i) &&
    mesh.isEnabled(false) &&
    mesh.isVisible &&
    mesh.visibility > 0 &&
    !mesh.isDisposed();
  let disposed = false,
    turn = 0;
  /** The mesh at each place in the list when it was last looked at closely. */
  const metAt: AbstractMesh[] = [];
  /** Meshes that are prepared even when hidden, nearly all for their instances, and the turn of the last time. */
  const owners = new Map<AbstractMesh, number>();
  const candidates: Scene["getActiveMeshCandidates"] = function () {
    const upstream = previous.call(scene);
    // A custom selector can have observable side effects even for hidden uses.
    if (disposed || !enabled() || typeof scene.customLODSelector === "function")
      return upstream;
    nextPass();
    emitters.clear();
    for (const system of scene.particleSystems)
      if (system.isStarted()) emitters.add(system.emitter);
    result.length = 0;
    turn++;
    const prepare = (owner: AbstractMesh) => {
      if (owners.get(owner) === turn) return;
      owners.set(owner, turn);
      result.data[result.length++] = owner;
    };
    for (let i = 0; i < upstream.length; i++) {
      const mesh = upstream.data[i];
      // Zero masks belong to offscreen passes or originals drawn in a
      // batch. Explicit glow and shadow lists still visit their own meshes.
      if (drawable(mesh, i) && mesh.layerMask !== 0) {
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
    for (const [owner, prepared] of owners)
      if (owner.isDisposed()) owners.delete(owner);
      else if (prepared !== turn) owner._preActivate();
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
      nextPass();
      // Written over, not emptied: an emptied list gives its memory back.
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (drawable(mesh, i)) receivers[len++] = mesh;
      }
      receivers.length = len;
      return receivers;
    },
    materialUses() {
      if (!enabled()) return scene.meshes;
      nextPass();
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        if (drawable(mesh, i) || !isStaticMaterialUse(mesh))
          materialUses[len++] = mesh;
      }
      materialUses.length = len;
      return materialUses;
    },
    /** `hidden`: also the hidden uses that keep a shared material live. */
    materialUseScan(hidden = true): MaterialUseScan | undefined {
      if (!enabled()) return undefined;
      nextPass();
      let len = 0;
      const meshes = scene.meshes;
      for (let i = 0; i < meshes.length; i++) {
        const mesh = meshes[i];
        const vis = drawable(mesh, i);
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
      parents.clear();
      owners.clear();
      metAt.length =
        parentAt.length =
        slotAt.length =
        found.length =
        receivers.length =
        materialUses.length =
        materialVisible.length =
        materialEligible.length =
        materialScan.length =
          0;
    },
  };
}
