/** What belongs to the player: the blue of the game, built from grounds alone, without frames. The
 * pages before the game wear it as well, so it stands apart from the themes of the factions. */
import type { PartPaint, UiSkin } from "@sidereal/ui/theme";
import { loadBuilds } from "../control-builds";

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

/** The same with the painters it needs. */
export function quietLook(): UiSkin {
  loadBuilds();
  return QUIET;
}
