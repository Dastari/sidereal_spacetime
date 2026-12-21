import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import { CREW_STUDY, crewStudyUrl } from "@sidereal/content/crew-study";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { parseGaitSet, type GaitSet } from "./crew-gait";

const animations = new WeakMap<Scene, Promise<AssetContainer>>();
/** Parse the pinned animation GLB once per scene; actors clone tracks onto their own joints. */
export function loadStudyAnimations(scene: Scene) {
  let promise = animations.get(scene);
  if (!promise) {
    promise = SceneLoader.LoadAssetContainerAsync(
      "",
      crewStudyUrl(CREW_STUDY.animation.file),
      scene,
      undefined,
      ".glb",
    );
    animations.set(scene, promise);
    promise
      .then((container) => {
        if (scene.isDisposed) container.dispose();
        else scene.onDisposeObservable.addOnce(() => container.dispose());
      })
      .catch(() => animations.delete(scene));
  }
  return promise;
}

const gaits = new WeakMap<Scene, Promise<GaitSet | undefined>>();
/** Decode the gait set once per scene. Without it the crew keep the first library's strides. */
export function loadStudyGaits(scene: Scene) {
  let promise = gaits.get(scene);
  if (!promise) {
    promise = fetch(crewGaitUrl(CREW_GAITS.file))
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return parseGaitSet(
          new Uint8Array(await response.arrayBuffer()),
          CREW_GAITS,
        );
      })
      .catch((error: unknown) => {
        gaits.delete(scene);
        console.warn("Crew gaits unavailable", error);
        return undefined;
      });
    gaits.set(scene, promise);
  }
  return promise;
}
