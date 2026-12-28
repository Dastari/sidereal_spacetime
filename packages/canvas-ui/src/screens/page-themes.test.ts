import {
  type ControlPart,
  resolveControlStyle,
  uiTheme,
  withSkin,
} from "@sidereal/ui/theme";
import { contrast } from "@sidereal/ui/theme-builds";
import { expect, test } from "vitest";
import { pageLook } from "./page-themes";
import { SCREEN_LOOKS } from "./themes";
import type { ScreenTheme } from "@sidereal/content/world-screens";

const PARTS: ControlPart[] = [
    ...(["main", "action", "row", "tab"] as const),
    ...(["field", "close", "arrow"] as const),
  ],
  STATES = {
    rest: {},
    hover: { hovered: true },
    pressed: { pressed: true },
    chosen: { selected: true },
    "chosen, hover": { selected: true, hovered: true },
    focus: { focused: true },
    "chosen, focus": { selected: true, focused: true },
    disabled: { disabled: true },
  };

test("every theme can be read in every state, also in an alarm", () => {
  const wrong: string[] = [];
  for (const theme of Object.keys(SCREEN_LOOKS) as ScreenTheme[]) {
    // The game's own look is measured with the kit.
    if (theme === "plain") continue;
    for (const alert of [false, "warning", true] as const) {
      const look = pageLook(theme, alert);
      withSkin(look.skin, () => {
        const say = (what: string, value: number, least: number) => {
          if (value < least)
            wrong.push(`${theme} ${alert} ${what}: ${value.toFixed(2)}`);
        };
        const { colors, surface } = uiTheme;
        say("words", contrast(colors.text, surface.panel), 7);
        say("title", contrast(look.band.ink, look.band.fill), 3);
        for (const part of PARTS)
          for (const [name, state] of Object.entries(STATES)) {
            const style = resolveControlStyle({
                ...{ variant: "secondary", part, ...state },
              }),
              where = `${part} ${name}`;
            // An outline is drawn as it always was.
            if (style.build === "outline") continue;
            // Signs without a word, and what cannot be used now.
            const large =
              part === "close" || part === "arrow" || name === "disabled";
            say(where, contrast(style.text, style.ground), large ? 3 : 4.5);
            say(where + " ring", contrast(style.ring, style.ground), 3);
            if (name.startsWith("chosen"))
              say(where + " mark", contrast(style.mark, style.ground), 3);
          }
      });
    }
  }
  expect(wrong).toEqual([]);
});
