import type { Scene } from "@babylonjs/core/scene";

// Babylon caches effects by name and defines across a scene. Choose once per engine,
// never mix languages while materials from the previous selection are still alive.
const preferences = new WeakMap<object, boolean>();
export function useNativeShaders(scene: Scene) {
  const engine = scene.getEngine();
  if (!engine.isWebGPU) return false;
  let active = preferences.get(engine);
  if (active === undefined) {
    active =
      new URLSearchParams(globalThis.location?.search).get("wgsl") === "1";
    preferences.set(engine, active);
  }
  return active;
}
