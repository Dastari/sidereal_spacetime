import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import {
  CREW_FIRST_ANIMS_URL,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { parseGaitSet, type GaitSet } from "./crew-gait";

const firstAnimations = new WeakMap<Scene, Promise<AssetContainer>>();
const allAnimations = new WeakMap<Scene, Promise<AssetContainer>>();
/** Parse a pinned animation GLB once per scene; actors clone tracks onto their own joints. */
function loadOnce(
  loads: WeakMap<Scene, Promise<AssetContainer>>,
  scene: Scene,
  url: string,
) {
  let promise = loads.get(scene);
  if (!promise) {
    promise = SceneLoader.LoadAssetContainerAsync(
      "",
      url,
      scene,
      undefined,
      ".glb",
    );
    loads.set(scene, promise);
    promise
      .then((container) => {
        if (scene.isDisposed) container.dispose();
        else scene.onDisposeObservable.addOnce(() => container.dispose());
      })
      .catch(() => loads.delete(scene));
  }
  return promise;
}
/** Standing, walking and sitting: enough for a first picture. */
export const loadFirstStudyAnimations = (scene: Scene) =>
  loadOnce(firstAnimations, scene, CREW_FIRST_ANIMS_URL);
/** Every clip. */
export const loadStudyAnimations = (scene: Scene) =>
  loadOnce(allAnimations, scene, crewStudyUrl(CREW_STUDY.animation.file));

const RETRY_S = [2, 10, 30];
/** Every clip for a body that already stands there. Gives up after some tries; the next body tries again. */
export async function followStudyAnimations(
  scene: Scene,
  wanted: () => boolean,
) {
  for (const wait of [...RETRY_S, undefined]) {
    try {
      const source = await loadStudyAnimations(scene);
      return wanted() && !scene.isDisposed ? source : undefined;
    } catch (error) {
      if (wait === undefined || !wanted() || scene.isDisposed) {
        console.warn("Crew animations unavailable", error);
        return;
      }
      await new Promise((done) => setTimeout(done, wait * 1000));
      if (!wanted() || scene.isDisposed) return;
    }
  }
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
