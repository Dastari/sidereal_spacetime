/**
 * What the windows wear. A window of a ship has the colours of the faction that built
 * the ship; what belongs to the player is the blue of the game, without any frames.
 */
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { QUIET } from "../quiet-look";
import type { WindowLooks } from "../toolkit";
import { loadBuilds } from "../control-builds";
import { windowSkin } from "./page-themes";
export { QUIET, wearQuiet } from "../quiet-look";

const made = new Map<ScreenTheme, WindowLooks>();
/** The same object for the same theme, so that nothing is worked out twice. */
export function windowLooks(place: ScreenTheme = "plain"): WindowLooks {
  let looks = made.get(place);
  if (!looks) {
    loadBuilds();
    made.set(
      place,
      (looks = { own: QUIET, place: windowSkin(place) ?? QUIET }),
    );
  }
  return looks;
}
