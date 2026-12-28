import { SceneLoader } from "@babylonjs/core/Loading/sceneLoader";
import type { Scene } from "@babylonjs/core/scene";
import type { AssetContainer } from "@babylonjs/core/assetContainer";
import {
  CREW_FIRST_ANIMS_URL,
  CREW_STUDY,
  crewStudyUrl,
} from "@sidereal/content/crew-study";
import { CREW_GAITS, crewGaitUrl } from "@sidereal/content/crew-gaits";
import { lineFree } from "../asset-downloads";
import { FIRST_FRAME_PATIENCE_MS } from "../first-frame-gate";
import { parseGaitSet, type GaitSet } from "./crew-gait";

const firstAnimations = new WeakMap<Scene, Promise<AssetContainer>>();
const allAnimations = new WeakMap<Scene, Promise<AssetContainer | undefined>>();
const parse = async (scene: Scene, from: string | Uint8Array) => {
  const container = await SceneLoader.LoadAssetContainerAsync(
    "",
    from,
    scene,
    undefined,
    ".glb",
  );
  if (scene.isDisposed) container.dispose();
  else scene.onDisposeObservable.addOnce(() => container.dispose());
  return container;
};
/**
 * Standing, walking and sitting: enough for a first picture. Parsed once per scene; actors clone
 * tracks onto their own joints.
 */
export function loadFirstStudyAnimations(scene: Scene) {
  let promise = firstAnimations.get(scene);
  if (!promise) {
    promise = parse(scene, CREW_FIRST_ANIMS_URL);
    firstAnimations.set(scene, promise);
    promise.catch(() => firstAnimations.delete(scene));
  }
  return promise;
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const RETRY_S = [2, 10, 30];
/** The first body is made while the world is still put together. */
const WORLD_MS = 250;
/**
 * Every clip, once per scene, after the first picture. The download is not one of the scene's own,
 * because the game does not show itself while the scene still loads something. Gives nothing after
 * some failed tries; the next body tries again.
 */
export function loadAllStudyAnimations(scene: Scene) {
  let promise = allAnimations.get(scene);
  if (!promise) {
    promise = (async () => {
      // Asking whether the scene is ready builds the shaders of all that is in it: without its lights and
      // copies these were others than those of the game.
      await pause(WORLD_MS);
      await Promise.race([
        scene.whenReadyAsync(),
        pause(FIRST_FRAME_PATIENCE_MS),
      ]);
      // On a first visit the ship is still coming in, and its files are needed before these.
      await lineFree(FIRST_FRAME_PATIENCE_MS);
      for (const wait of [...RETRY_S, undefined]) {
        if (scene.isDisposed) return;
        try {
          const response = await fetch(crewStudyUrl(CREW_STUDY.animation.file));
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (scene.isDisposed) return;
          return await parse(scene, bytes);
        } catch (error) {
          if (wait) await pause(wait * 1000);
          else console.warn("Crew animations unavailable", error);
        }
      }
      allAnimations.delete(scene);
    })();
    allAnimations.set(scene, promise);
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
