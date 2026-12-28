/**
 * What the windows wear. A window of a ship has the colours of the faction that built
 * the ship; what belongs to the player is the blue of the game, without any frames.
 */
import type { ScreenTheme } from "@sidereal/content/world-screens";
import type { PartPaint, UiSkin } from "@sidereal/ui/theme";
import type { WindowLooks } from "../toolkit";
import { loadBuilds } from "../control-builds";
import { windowSkin } from "./page-themes";

const INK = "#f4faff",
  NIGHT = "#02142f",
  CYAN = "#2fe6ff";
const ground = (
  rest: string,
  hover: string,
  press: string,
  more: Partial<PartPaint> = {},
): Partial<PartPaint> => ({
  ...{ rest, hover, press, chosen: "#0b55a8" },
  ...{ ink: INK, chosenInk: "#ffffff", edge: CYAN, line: "", ...more },
});
/** The colours of the game itself, built from grounds alone. */
export const QUIET: UiSkin = {
  colors: { input: "#0a2c5c", raised: "#0c3a78" },
  surface: { raised: "#062660", inset: "#011235" },
  build: {
    ...{ main: "fill", action: "fill", row: "fill", tab: "flat" },
    ...{ field: "fill", close: "flat", arrow: "flat" },
  },
  panel: { form: "fill", window: "#021a47" },
  parts: {
    main: ground(CYAN, "#9af4ff", "#17a5c9", {
      ...{ chosen: CYAN, ink: NIGHT, chosenInk: NIGHT, edge: NIGHT },
    }),
    action: ground("#0b3a7c", "#1257b4", "#062350"),
    row: ground("#07295c", "#0d4189", "#041a3f"),
    tab: ground("", "#0b3a7c", "#062350", { ink: "#b9daf5" }),
    arrow: ground("", "#1257b4", "#062350"),
    close: ground("", "#1257b4", "#062350", { ink: "#b9daf5" }),
  },
};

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
