import {
  type ControlPart,
  resolveControlStyle,
  uiTheme,
  withSkin,
} from "@sidereal/ui/theme";
import { contrast } from "@sidereal/ui/theme-builds";
import { expect, test } from "vitest";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { onControl } from "../later-builds";
import { SCREEN_LOOKS } from "./themes";
import { windowLooks } from "./window-looks";

const LOOKS = (Object.keys(SCREEN_LOOKS) as ScreenTheme[]).map(
  (theme) => [theme, windowLooks(theme).place] as const,
);

test("the player's own windows look the same everywhere, without a frame", () => {
  const { own, place } = windowLooks();
  expect(place).toBe(own);
  expect(windowLooks("federation").own).toBe(own);
  expect(windowLooks("federation").place).not.toBe(own);
  withSkin(own, () => expect(uiTheme.panel.form).toBe("fill"));
  expect(uiTheme.panel.form).toBe("frame");
});

test("every window is read on its ground, on its fields and on its cards", () => {
  const wrong: string[] = [];
  for (const [theme, skin] of LOOKS)
    withSkin(skin, () => {
      const { colors: c, panel, surface } = uiTheme;
      const say = (what: string, value: number, least: number) => {
        if (value < least) wrong.push(`${theme} ${what}: ${value.toFixed(2)}`);
      };
      const ground = panel.window || surface.raised;
      for (const [name, on] of Object.entries({ ground, field: c.input })) {
        say(`text on ${name}`, contrast(c.text, on), 4.5);
        say(`soft on ${name}`, contrast(c.textSecondary, on), 4.5);
      }
      for (const tone of ["danger", "warning", "success", "accent"] as const)
        say(tone, contrast(c[tone], ground), 4.5);
      for (const mark of ["primary", "energy", "shield", "health"] as const)
        say(mark, contrast(c[mark], ground), 3);
      const broken = resolveControlStyle({ variant: "danger", part: "row" });
      if (broken.build !== "outline")
        say("a broken part", broken.fill ? 3 : 1, 3);
    });
  expect(wrong).toEqual([]);
});

test("whatever stands on a control has the letters that are read there", () => {
  const wrong: string[] = [];
  const parts: ControlPart[] = ["main", "action", "row", "tab"];
  const states = [{}, { hovered: true }, { pressed: true }, { selected: true }];
  for (const [theme, skin] of LOOKS)
    withSkin(skin, () => {
      for (const part of parts)
        for (const state of states) {
          const style = resolveControlStyle({
            ...{ variant: "secondary", part, ...state },
          });
          // An outline is drawn as it always was.
          if (!style.fill || style.build === "outline") continue;
          onControl(style, () => {
            const { text, textSecondary, warning } = uiTheme.colors;
            for (const ink of [text, textSecondary, warning])
              if (contrast(ink, style.fill) < 4.5)
                wrong.push(
                  `${theme} ${part} ${Object.keys(state)}: ${contrast(ink, style.fill).toFixed(2)}`,
                );
          });
        }
    });
  expect(wrong).toEqual([]);
});
