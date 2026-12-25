import type { Scene } from "@babylonjs/core/scene";

/**
 * Lets `scene.render()` move everything and draw nothing. Without a graphics card the camera's
 * part only sorts meshes for a picture nobody sees, and took a third of the time of a test that
 * measures joints. Not for tests that read skinned vertices: those are refreshed for the camera.
 */
export function drawNothing(scene: Scene) {
  scene.customRenderFunction = () =>
    scene.onBeforeRenderObservable.notifyObservers(scene);
}
