import type { Scene } from "@babylonjs/core/scene";
import { guardLightFilter } from "./ended-engine";

// The environment loader hands the GPU work off after the source cube loads.
// A short-lived editor may unmount between that handoff and the final mip.
const pending = new WeakMap<Scene, Promise<void>>();
export function startStudioPrefilter(scene: Scene) {
  guardLightFilter();
  let finish!: () => void;
  const work = new Promise<void>((resolve) => {
    finish = resolve;
  });
  pending.set(scene, work);
  return () => {
    if (pending.get(scene) === work) pending.delete(scene);
    finish();
  };
}
export function afterStudioPrefilter(scene: Scene, release: () => void) {
  guardLightFilter();
  const work = pending.get(scene);
  if (work) void work.then(release);
  else release();
}
