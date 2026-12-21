import type { Scene } from "@babylonjs/core/scene";

/** Defer observer-only pointer-up picks after orbit drags until `PointerInfo.pickInfo` is read. */
export function configureOrbitScenePicking(
  scene: Pick<Scene, "lazyPointerUpPicking" | "skipPointerMovePicking">,
  options?: { skipPointerMovePicking?: boolean },
) {
  if (options?.skipPointerMovePicking) scene.skipPointerMovePicking = true;
  scene.lazyPointerUpPicking = true;
}
