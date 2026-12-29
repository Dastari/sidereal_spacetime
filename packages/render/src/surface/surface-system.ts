/**
 * The one material system (#2969), the door the game goes through. It is switched off: only `?surfaces=1` in
 * the address asks for it, and until then no file is loaded, no picture made and no shader built.
 */
import type { Scene } from "@babylonjs/core/scene";
import { loadRelief } from "./relief-file";
import {
  SURFACE_TIERS,
  surfaceMaterial,
  SurfaceStore,
  type SurfaceTier,
} from "./surface-plugin";

export const surfacesWanted = (
  search: string | undefined = globalThis.location?.search,
) => new URLSearchParams(search ?? "").get("surfaces") === "1";

const systems = new WeakMap<Scene, Promise<SurfaceSystem | undefined>>();
export type SurfaceSystem = ReturnType<typeof build>;

function build(scene: Scene, store: SurfaceStore, tier: SurfaceTier) {
  let shared: ReturnType<typeof surfaceMaterial> | undefined;
  scene.onDisposeObservable.addOnce(() => store.dispose());
  return {
    store,
    /** The one material of everything solid. */
    get material() {
      return (shared ??= surfaceMaterial(store, tier));
    },
  };
}

/** Nothing when it is switched off, or when its file does not arrive: then the materials of today stay. */
export function surfaceSystem(
  scene: Scene,
  tier: SurfaceTier = "high",
  load = loadRelief,
  wanted = surfacesWanted(),
): Promise<SurfaceSystem | undefined> {
  if (!wanted) return Promise.resolve(undefined);
  let system = systems.get(scene);
  if (!system) {
    system = load(SURFACE_TIERS[tier].relief)
      .then(({ layers, size }) =>
        scene.isDisposed
          ? undefined
          : build(scene, new SurfaceStore(scene, layers, size), tier),
      )
      .catch((error) => {
        console.warn("The materials of today stay", error);
        return undefined;
      });
    systems.set(scene, system);
  }
  return system;
}
