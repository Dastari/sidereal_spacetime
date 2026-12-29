/** (#2969) The small part that every ship loads: without `?surfaces=1` nothing else of it is fetched. */
import type { Scene } from "@babylonjs/core/scene";

export const surfacesWanted = (
  search: string | undefined = globalThis.location?.search,
) => new URLSearchParams(search ?? "").get("surfaces") === "1";

/** Nothing when it is switched off or cannot be had: then the ship keeps the materials of today. */
export async function openSurfaces(
  scene: Scene,
  roomOf: (object: string) => string | null | undefined,
) {
  if (!surfacesWanted()) return undefined;
  try {
    const [{ surfaceSystem }, { ShipSurfaces }] = await Promise.all([
      import("./surface-system"),
      import("./ship-surfaces"),
    ]);
    return ShipSurfaces.open(await surfaceSystem(scene), roomOf);
  } catch (error) {
    console.warn("The materials of today stay", error);
    return undefined;
  }
}
