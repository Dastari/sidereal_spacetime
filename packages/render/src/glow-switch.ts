import type { Scene } from "@babylonjs/core/scene";

type Layer = { isEnabled: boolean };
/** While F3 glow is off, remember which layers the current view would use. */
const suppressed = new WeakMap<Scene, WeakMap<Layer, boolean>>();

/** A ship can be loaded, parked and boarded between two applications of the
 * graphics settings. Never wake its mask for part of a frame while glow is off. */
export function setGlowLayerEnabled(
  scene: Scene,
  layer: Layer,
  enabled: boolean,
) {
  const saved = suppressed.get(scene);
  saved?.set(layer, enabled);
  const next = !saved && enabled;
  if (layer.isEnabled === next) return false;
  layer.isEnabled = next;
  return true;
}

/** Whether a layer that sleeps now can wake up while the settings stay as they are. */
export const glowCanWake = (scene: Scene) => !suppressed.has(scene);

export function applyGlowSwitch(scene: Scene, enabled: boolean) {
  let saved = suppressed.get(scene);
  if (enabled) {
    if (!saved) return;
    for (const layer of scene.effectLayers ?? []) {
      const wanted = saved.get(layer);
      if (wanted !== undefined) layer.isEnabled = wanted;
    }
    suppressed.delete(scene);
    return;
  }
  if (!saved) suppressed.set(scene, (saved = new WeakMap()));
  for (const layer of scene.effectLayers ?? []) {
    if (!saved.has(layer)) saved.set(layer, layer.isEnabled);
    layer.isEnabled = false;
  }
}
