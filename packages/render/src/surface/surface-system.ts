/**
 * The one material system (#2969), the door the game goes through. With `?surfaces=0` in the address no file is
 * loaded, no picture made and no shader built, and ships wear the materials of before.
 */
import type { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import type { Scene } from "@babylonjs/core/scene";
import { surfacesWanted } from "./open-surfaces";
import { afterStudioPrefilter } from "../studio-prefilter";
import { loadRelief } from "./relief-file";
import {
  SURFACE_TIERS,
  surfaceMaterial,
  SurfaceStore,
  type SurfaceTier,
} from "./surface-plugin";

export { surfacesWanted } from "./open-surfaces";

const systems = new WeakMap<Scene, SurfaceSystem>();
export type SurfaceSystem = ReturnType<typeof build>;

/** How long a closed world may stay for the light tables of its materials, in milliseconds. */
const LEAVING = 2000;
/** Both light tables that a new material asks for, the studio and Babylon's own, are still worked on after a scene is
 * gone. That throws, or leaves a picture on the graphics card that nobody can free. */
function whenLit(scene: Scene, then: () => void) {
  const until = performance.now() + LEAVING,
    look = () => {
      const table = scene.environmentBRDFTexture;
      if (table && !table.isReady() && performance.now() < until)
        setTimeout(look, 10);
      else then();
    };
  afterStudioPrefilter(scene, look);
}

function build(scene: Scene, tier: SurfaceTier, load: typeof loadRelief) {
  const { relief, fine } = SURFACE_TIERS[tier],
    store = new SurfaceStore(scene, relief),
    stop = new AbortController();
  let shared: ReturnType<typeof surfaceMaterial> | undefined,
    closed = false,
    leaving = false,
    asked = false;
  /** The relief comes when it comes: nobody waits for it. */
  const sharpen = () => {
      if (asked || closed) return;
      asked = true;
      load(relief, stop.signal).then(
        (picture) => {
          if (!closed) store.fill(picture);
        },
        (error) => {
          if (closed) return;
          console.warn("The surfaces stay without their fine relief", error);
          // The next ship asks again.
          asked = false;
        },
      );
    },
    free = () => {
      shared?.dispose();
      store.dispose();
    },
    /** Calling it twice is fine. */
    dispose = () => {
      if (closed) return;
      closed = true;
      stop.abort(Error("The world is closed"));
      systems.delete(scene);
      whenLit(scene, free);
    },
    end = scene.dispose.bind(scene);
  scene.dispose = () => {
    // An engine that closes asks until its scenes are gone, so only the first time waits.
    if (leaving) return end();
    leaving = true;
    whenLit(scene, () => {
      if (!scene.isDisposed) end();
    });
  };
  scene.onDisposeObservable.addOnce(dispose);
  // Without fine relief its file holds only the marks of use, and clean ships have none.
  if (!fine) store.onUsed = sharpen;
  return {
    store,
    /** For each ship that opens: a file that did not come is asked for again. */
    open: () => {
      if (fine || store.isUsed) sharpen();
    },
    /** A copy with lamps of its own. Whoever asks for it lets go of it. */
    make: (skin?: (material: PBRMaterial) => unknown) =>
      surfaceMaterial(
        store,
        tier,
        skin ? "surface:structure" : "surface",
        skin,
      ),
    /** The one material of everything solid. */
    get material() {
      return (shared ??= surfaceMaterial(store, tier));
    },
    dispose,
  };
}

/**
 * Nothing when it is switched off or when this machine cannot hold its pictures: then the materials of today stay. It
 * waits for no file, for a loading screen stands before it. Until the relief is there each surface has the mean of it.
 */
export function surfaceSystem(
  scene: Scene,
  tier: SurfaceTier = "high",
  load = loadRelief,
  wanted = surfacesWanted(globalThis.location?.search, tier),
): SurfaceSystem | undefined {
  if (!wanted || scene.isDisposed) return undefined;
  let system = systems.get(scene);
  if (!system) {
    try {
      system = build(scene, tier, load);
    } catch (error) {
      console.warn("The materials of today stay", error);
      return undefined;
    }
    systems.set(scene, system);
  }
  system.open();
  return system;
}
