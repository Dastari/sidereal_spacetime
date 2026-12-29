/** (#2969) The small part that every ship loads. `?surfaces=0` in the address brings the materials of before back,
 * and then nothing else of it is fetched. On low quality and phones surfaces stay off by default unless `?surfaces=1`
 * is passed. */
import type { Scene } from "@babylonjs/core/scene";
import { qualityOf } from "../quality-presets";
import type { ShipRooms, SurfaceMesh } from "./ship-surfaces";
import type { SurfaceTier } from "./surface-plugin";

const isPhonePointer = () =>
  !!globalThis.matchMedia?.("(pointer: coarse)").matches;

/** On for desktop medium/high/ultra; off by default on low quality and phones unless `?surfaces=1` is set.
 * Code that runs without a page (tests, tools) asks for it itself. */
export const surfacesWanted = (
  search: string | undefined = globalThis.location?.search,
  tier?: SurfaceTier,
  phone = isPhonePointer(),
) => {
  if (search === undefined) return false;
  const flag = new URLSearchParams(search).get("surfaces");
  if (flag === "0") return false;
  if (flag === "1") return true;
  return tier !== "low" && !phone;
};

export const surfaceOf = (mesh: { metadata: unknown }) =>
  (mesh.metadata as { surface?: SurfaceMesh } | null)?.surface;

/** On a phone the fine relief is not worth its download, whatever the graphics step. */
export const surfaceTier = (
  preset: ReturnType<typeof qualityOf>["preset"],
  phone = isPhonePointer(),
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
  const tier = surfaceTier(qualityOf(scene).preset);
  if (!surfacesWanted(globalThis.location?.search, tier)) return undefined;
  try {
    const [{ surfaceSystem }, { ShipSurfaces }] = await surfaceCode();
    return ShipSurfaces.open(
      surfaceSystem(scene, tier, undefined, true),
      rooms,
    );
  } catch (error) {
    console.warn("The materials of today stay", error);
    return undefined;
  }
}
