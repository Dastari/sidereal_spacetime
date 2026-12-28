import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { Scene } from "@babylonjs/core/scene";

const switches = new WeakMap<Scene, (early: boolean) => void>();

export function setEarlySky(scene: Scene, early: boolean) {
  switches.get(scene)?.(early);
}

/** The sky writes no depth and its vertices lie on the far plane. Let opaque
 * surfaces reject it before the star field and other transparent layers.
 * Render targets (including the picture behind ice) own separate queues. */
export function drawSkyAfterSolids(sky: Mesh) {
  const scene = sky.getScene();
  const group = sky.renderingGroupId;
  const compare = (a: SubMesh, b: SubMesh) => {
    if (a.getMesh() === sky) return b.getMesh() === sky ? 0 : 1;
    if (b.getMesh() === sky) return -1;
    return RenderingGroup.PainterSortCompare(a, b);
  };
  let early = false;
  const sync = () =>
    scene.setRenderingOrder(group, !early && sky.isEnabled() ? compare : null);
  switches.set(scene, (value) => {
    early = value;
    sync();
  });
  // Use Babylon's default sort while the environment is off indoors.
  const observer = sky.onEffectiveEnabledStateChangedObservable.add(sync);
  sync();
  return () => {
    sky.onEffectiveEnabledStateChangedObservable.remove(observer);
    switches.delete(scene);
    scene.setRenderingOrder(group);
  };
}
