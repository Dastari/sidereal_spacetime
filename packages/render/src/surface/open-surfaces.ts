/** (#2969) The small part that every ship loads. `?surfaces=0` in the address brings the materials of before back,
 * and then nothing else of it is fetched. On low quality and phones surfaces stay off by default unless `?surfaces=1`
 * is passed. */
import type { Scene } from "@babylonjs/core/scene";
import { qualityOf } from "../quality-presets";
import { deviceQuality } from "../render-quality";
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
// A computer on low quality does not even fetch the code.
if (
  surfacesWanted() &&
  surfacesWanted(undefined, surfaceTier(deviceQuality().preset))
)
  surfaceCode().catch(() => {});

/** The first ship of a scene decides, behind its loading screen. Another graphics step chosen while playing counts from
 * the next load: otherwise a ship would mix both kinds of materials and prepare new ones in the middle of the game. */
const decided = new WeakMap<Scene, { tier: SurfaceTier; wanted: boolean }>();
export function sceneSurfaces(scene: Scene) {
  let choice = decided.get(scene);
  if (!choice) {
    const tier = surfaceTier(qualityOf(scene).preset);
    choice = { tier, wanted: surfacesWanted(undefined, tier) };
    decided.set(scene, choice);
  }
  return choice;
}

/** Nothing when it is switched off or cannot be had: then the ship keeps the materials of today. */
export async function openSurfaces(scene: Scene, rooms: ShipRooms) {
  const { tier, wanted } = sceneSurfaces(scene);
  if (!wanted) return undefined;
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
