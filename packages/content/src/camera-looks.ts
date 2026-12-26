import type { ScreenTheme } from "./world-screens";

/** How the cameras of a place show it: in its own colours, in the one green of an old
 * set, or with blue shadows and warm lights. It is the same for everybody who looks. */
export const CAMERA_LOOKS = ["colour", "phosphor", "dusk"] as const;
export type CameraLook = (typeof CAMERA_LOOKS)[number];

/** Who runs the place buys such cameras. Whoever is not here has them in colour. */
const BY_FACTION: Partial<Record<ScreenTheme, CameraLook>> = {
  // Old sets, as their other screens are.
  riftjack: "phosphor",
  corsair: "phosphor",
  // Amber lamps and gold stand out.
  industrial: "dusk",
  aurelian: "dusk",
  umbra: "dusk",
};
/** What is set for the one camera, then for its station or ship, then the faction's. */
export function cameraLook(
  place: { readonly cameraLook?: CameraLook },
  faction: ScreenTheme | undefined,
  camera?: { readonly look?: CameraLook },
): CameraLook {
  const look =
    camera?.look ?? place.cameraLook ?? (faction && BY_FACTION[faction]);
  // A plan from the station designer comes as it is.
  return look && CAMERA_LOOKS.includes(look) ? look : "colour";
}
