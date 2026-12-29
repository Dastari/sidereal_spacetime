/**
 * The one material system (#2969), the door the game goes through. It is switched off: only `?surfaces=1` in
 * the address asks for it, and until then no file is loaded, no picture made and no shader built.
 */
import type { Scene } from "@babylonjs/core/scene";
import { surfacesWanted } from "./open-surfaces";
import { afterStudioPrefilter } from "../studio-prefilter";
import { loadRelief, RELIEF_WAIT } from "./relief-file";
import {
  SURFACE_TIERS,
  surfaceMaterial,
  SurfaceStore,
  type SurfaceTier,
} from "./surface-plugin";

export { surfacesWanted } from "./open-surfaces";

const systems = new WeakMap<Scene, Promise<SurfaceSystem | undefined>>();
export type SurfaceSystem = ReturnType<typeof build>;

function build(scene: Scene, store: SurfaceStore, tier: SurfaceTier) {
  let shared: ReturnType<typeof surfaceMaterial> | undefined,
    closed = false;
  /** The studio light that the material asked for may still be on its way to the graphics card, and would come to
   * something that is gone. So this waits for it; calling it twice is fine. */
  const dispose = () => {
    if (closed) return;
    closed = true;
    systems.delete(scene);
    afterStudioPrefilter(scene, () => {
      shared?.dispose();
      store.dispose();
    });
  };
  scene.onDisposeObservable.addOnce(dispose);
  return {
    store,
    /** A copy with lamps of its own. Whoever asks for it lets go of it. */
    make: () => surfaceMaterial(store, tier),
    /** The one material of everything solid. */
    get material() {
      return (shared ??= surfaceMaterial(store, tier));
    },
    dispose,
  };
}

/**
 * Nothing when it is switched off, when its file does not arrive in time or is a wrong one, when this machine cannot
 * hold it, or when the world is closed meanwhile: then the materials of today stay. It never fails and never waits
 * longer than `wait`, for a loading screen stands before it.
 */
export function surfaceSystem(
  scene: Scene,
  tier: SurfaceTier = "high",
  load = loadRelief,
  wanted = surfacesWanted(),
  wait = RELIEF_WAIT,
): Promise<SurfaceSystem | undefined> {
  if (!wanted || scene.isDisposed) return Promise.resolve(undefined);
  let system = systems.get(scene);
  if (!system) {
    const stop = new AbortController(),
      late = setTimeout(
        () => stop.abort(Error("The relief picture takes too long")),
        wait,
      ),
      leaving = scene.onDisposeObservable.addOnce(() =>
        stop.abort(Error("The world is closed")),
      );
    system = new Promise<Awaited<ReturnType<typeof loadRelief>>>(
      (done, failed) => {
        // Whatever the loader does with it, nobody waits longer.
        stop.signal.addEventListener("abort", () => failed(stop.signal.reason));
        load(SURFACE_TIERS[tier].relief, stop.signal).then(done, failed);
      },
    )
      .then(({ layers, size }) => {
        if (scene.isDisposed) throw Error("The world is closed");
        return build(scene, new SurfaceStore(scene, layers, size), tier);
      })
      .catch((error) => {
        if (!scene.isDisposed)
          console.warn("The materials of today stay", error);
        return undefined;
      })
      .finally(() => {
        clearTimeout(late);
        leaving.remove();
      });
    systems.set(scene, system);
  }
  return system;
}
