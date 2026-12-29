/** (#2969) The small part that every ship loads. `?surfaces=0` in the address brings the materials of before back,
 * and then nothing else of it is fetched. */
import type { Scene } from "@babylonjs/core/scene";
import { qualityOf } from "../quality-presets";
import type { ShipRooms, SurfaceMesh } from "./ship-surfaces";

/** On in every page; code that runs without one (tests, tools) asks for it itself. */
export const surfacesWanted = (
  search: string | undefined = globalThis.location?.search,
) =>
  search !== undefined && new URLSearchParams(search).get("surfaces") !== "0";

export const surfaceOf = (mesh: { metadata: unknown }) =>
  (mesh.metadata as { surface?: SurfaceMesh } | null)?.surface;

/** On a phone the fine relief is not worth its download, whatever the graphics step. */
export const surfaceTier = (
  preset: ReturnType<typeof qualityOf>["preset"],
  phone = !!globalThis.matchMedia?.("(pointer: coarse)").matches,
) => (phone ? "low" : preset === "ultra" ? "high" : preset);

const fetchCode = () =>
  Promise.all([import("./surface-system"), import("./ship-surfaces")]);
let code: ReturnType<typeof fetchCode> | undefined;
/** Asked for together with the rest of the game, so that it is there when the first ship is built. */
const surfaceCode = () =>
  (code ??= fetchCode().catch((error) => {
    code = undefined;
    throw error;
  }));
if (surfacesWanted()) surfaceCode().catch(() => {});

/** Nothing when it is switched off or cannot be had: then the ship keeps the materials of today. */
export async function openSurfaces(scene: Scene, rooms: ShipRooms) {
  if (!surfacesWanted()) return undefined;
  try {
    const [{ surfaceSystem }, { ShipSurfaces }] = await surfaceCode(),
      // Like the detail maps, it follows the graphics step the world was loaded with.
      tier = surfaceTier(qualityOf(scene).preset);
    return ShipSurfaces.open(surfaceSystem(scene, tier), rooms);
  } catch (error) {
    console.warn("The materials of today stay", error);
    return undefined;
  }
}
