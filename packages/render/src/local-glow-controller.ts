import type { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Node } from "@babylonjs/core/node";
import type { Observer } from "@babylonjs/core/Misc/observable";

/** Deduplicates local glow emitter registration, cleans up disposed meshes from
 * `_includedOnlyMeshes`, and sleeps the GlowLayer when no emitter is active. */
export function createLocalGlowController(
  glow: GlowLayer,
  isGlowAllowed: () => boolean,
) {
  const localGlowEmitters = new Map<AbstractMesh, Observer<Node>>();
  let disposed = false;

  function include(mesh: AbstractMesh) {
    if (disposed || mesh.isDisposed()) return;
    glow.addIncludedOnlyMesh(mesh as Mesh);
    if (localGlowEmitters.has(mesh)) return;
    const observer = mesh.onDisposeObservable.addOnce(() => {
      localGlowEmitters.delete(mesh);
      glow.removeIncludedOnlyMesh(mesh as Mesh);
    });
    localGlowEmitters.set(mesh, observer);
  }

  function hasActiveEmitter() {
    for (const mesh of [...localGlowEmitters.keys()]) {
      if (mesh.isDisposed()) {
        localGlowEmitters.delete(mesh);
        glow.removeIncludedOnlyMesh(mesh as Mesh);
        continue;
      }
      if (mesh.isEnabled() && mesh.isVisible && mesh.visibility > 0)
        return true;
    }
    return false;
  }

  function sync() {
    if (disposed) return false;
    const enabled = isGlowAllowed() && hasActiveEmitter();
    glow.isEnabled = enabled;
    return enabled;
  }

  return {
    include,
    hasActiveEmitter,
    sync,
    count: () => localGlowEmitters.size,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [mesh, observer] of localGlowEmitters)
        mesh.onDisposeObservable.remove(observer);
      localGlowEmitters.clear();
    },
  };
}
