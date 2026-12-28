/**
 * How the pages on a glass are built in each theme: its ground, its panels and its
 * controls. Everything is drawn from the strip downwards, so that head and body look
 * like one hand. Signs and boards on the walls keep the looks of `themes.ts`.
 */
import type { ScreenTheme } from "@sidereal/content/world-screens";
import type { UiSkin } from "@sidereal/ui/theme";
import { loadBuilds } from "../control-builds";
import {
  type ScreenAlert,
  type ScreenLook,
  screenLook,
  type Seeds,
  skin,
} from "./themes";

type Build = Pick<UiSkin, "build" | "shape" | "parts" | "panel">;
interface PageLook extends Partial<Omit<ScreenLook, "skin">> {
  /** In place of the colours that the signs of the theme have. */
  readonly seeds?: Seeds;
  readonly built: Build;
}

/** Every part in one build. */
const all = (
  build: NonNullable<Build["build"]>[keyof NonNullable<Build["build"]>],
) => ({
  ...{ main: build, action: build, row: build, tab: build },
  ...{ field: build, close: build, arrow: build },
});
const IVORY = "#f3ecdb",
  NAVY = "#101d47",
  CRIMSON = "#d3213f";
const federation: Seeds = {
  ...{ mark: "edge", bar: "slant", corner: "slant" },
  ...{ night: "#0a1230", panel: "#0d1a42", top: "#0f1f4f" },
  ...{ main: IVORY, line: "#3a5191" },
  ...{ text: "#fdf9ee", soft: "#c9d3ee", muted: "#93a1ca" },
  ...{ accent: CRIMSON, cut: 10, glow: 0 },
};
/** The ivory plate of the head comes back in whatever is lit or leads on. */
const PLATES: PageLook = {
  seeds: federation,
  ground: { form: "plain" },
  built: {
    build: { ...all("fill"), main: "plate", tab: "plate", close: "flat" },
    shape: { main: "tail", action: "tail", row: "tail", arrow: "frame" },
    panel: { form: "open" },
    parts: {
      main: {
        ...{ rest: IVORY, hover: "#ffffff", press: "#d8cfb8", chosen: IVORY },
        ...{ ink: NAVY, chosenInk: NAVY, edge: CRIMSON, line: CRIMSON },
      },
      action: {
        ...{ rest: "#213678", hover: "#2f499a", press: "#16265a" },
        ...{ chosen: IVORY, ink: "#fdf9ee", chosenInk: NAVY, edge: CRIMSON },
      },
      row: {
        ...{ rest: "#18285d", hover: "#263c80", press: "#111e49" },
        ...{ chosen: IVORY, ink: "#c9d3ee", chosenInk: NAVY, edge: CRIMSON },
      },
      arrow: {
        ...{ rest: "#213678", hover: "#2f499a", press: "#16265a" },
        ...{ chosen: IVORY, ink: "#fdf9ee", chosenInk: NAVY, edge: IVORY },
      },
      close: { hover: CRIMSON, press: "#8f1229", ink: "#fdf9ee", line: "" },
    },
  },
};
/** The same colours with nothing around anything: letters, room and a thin line. */
export const FEDERATION_OPEN: PageLook = {
  seeds: federation,
  ground: { form: "plain" },
  built: {
    build: { ...all("flat"), main: "plate" },
    shape: { main: "tail", row: "square", action: "frame" },
    panel: { form: "open" },
    parts: {
      main: PLATES.built.parts!.main,
      action: {
        ...{ hover: "#1d2f69", press: "#111e49", chosen: IVORY },
        ...{ ink: "#fdf9ee", chosenInk: NAVY, edge: CRIMSON, line: CRIMSON },
      },
      row: {
        ...{ rest: "", hover: "#182859", press: "#111e49", chosen: "" },
        ...{ ink: "#c9d3ee", chosenInk: "#ffffff", edge: "#ef3f5c" },
        line: "#2b3f7c",
      },
      arrow: { hover: "#1d2f69", ink: "#fdf9ee", line: "" },
      close: { hover: CRIMSON, press: "#8f1229", ink: "#fdf9ee", line: "" },
    },
  },
};

const PITCH = "#16130b",
  YELLOW = "#ffb91f";
const LIME = "#c6f22e",
  ORANGE = "#ff8a1f";
const CREAM = "#efe8d3",
  SKY = "#7cc4f2";

const PAGE_LOOKS: Partial<Record<ScreenTheme, PageLook>> = {
  federation: PLATES,
  // The whole page is the yellow of the machines; what leads on is black.
  industrial: {
    seeds: {
      ...{ corner: "cut", bar: "blocks", mark: "edge" },
      ...{ night: YELLOW, panel: YELLOW, top: YELLOW },
      ...{ main: PITCH, line: "#7d5600" },
      ...{ text: PITCH, soft: "#3b2c06", muted: "#5d470c" },
      ...{ danger: "#8e0016", warning: "#7a2400", success: "#0b4a22" },
      ...{ cut: 0, glow: 0, border: 2 },
      faces: { title: { face: "label", scale: 1.3 } },
    },
    ground: { form: "plain" },
    band: {
      ...{ fill: PITCH, ink: "#ffffff", mark: "hazard", markColor: YELLOW },
    },
    built: {
      build: { ...all("fill"), row: "flat", tab: "flat" },
      panel: { form: "open" },
      parts: {
        main: {
          ...{ rest: PITCH, hover: "#3d3417", press: "#000000" },
          ...{ chosen: "#4a4024", ink: YELLOW, chosenInk: YELLOW },
          edge: YELLOW,
        },
        action: {
          ...{ rest: PITCH, hover: "#3d3417", press: "#000000" },
          ...{ chosen: "#4a4024", ink: YELLOW, chosenInk: YELLOW },
          edge: YELLOW,
        },
        arrow: {
          ...{ rest: PITCH, hover: "#3d3417", press: "#000000" },
          ...{ chosen: "#4a4024", ink: YELLOW, chosenInk: YELLOW },
          edge: YELLOW,
        },
        row: {
          ...{ rest: "", hover: "#f0a300", press: "#d99200", chosen: PITCH },
          ...{
            ink: PITCH,
            chosenInk: YELLOW,
            edge: "#ffffff",
            line: "#d99200",
          },
        },
        close: {
          ...{ rest: PITCH, hover: "#4a4024", press: "#000000" },
          ...{ ink: YELLOW, line: "" },
        },
      },
    },
  },
  // Flat blocks of slate blue under narrow white bands, numbers first.
  aegis: {
    seeds: {
      ...{ corner: "fold", bar: "ticks", mark: "edge" },
      ...{ night: "#071430", panel: "#0a1b40", top: "#0c2150" },
      ...{ main: "#8fe3ff", line: "#3c66a8" },
      ...{ text: "#f4faff", soft: "#b4d3f5", muted: "#83a5d2" },
      ...{ cut: 12, glow: 0 },
      faces: { title: { face: "label", scale: 1.3 } },
    },
    ground: { form: "plain" },
    built: {
      build: { ...all("fill"), main: "plate", close: "flat" },
      panel: { form: "fill" },
      parts: {
        main: {
          ...{ rest: "#ffffff", hover: "#dcebff", press: "#a9c4ea" },
          ...{ chosen: "#ffffff", ink: "#0a1b40", edge: "#1f4d99" },
        },
        action: {
          ...{ rest: "#1c4386", hover: "#2a5cb0", press: "#133163" },
          ...{ chosen: "#8fe3ff", ink: "#f4faff", chosenInk: "#071430" },
          edge: "#ffffff",
        },
        row: {
          ...{ rest: "#17376f", hover: "#24529d", press: "#0f2850" },
          ...{ chosen: "#2f6fce", ink: "#b4d3f5", chosenInk: "#ffffff" },
          edge: "#ffffff",
        },
        arrow: {
          ...{ rest: "#1c4386", hover: "#2a5cb0", press: "#133163" },
          ...{ ink: "#8fe3ff", edge: "#ffffff" },
        },
        close: { hover: "#2a5cb0", ink: "#ffffff", line: "" },
      },
    },
  },
  // Works: smelters, refineries, cranes. Nearly black, fine dots, one orange line for
  // what can be chosen, and a whole block of lime when it is done.
  works: {
    seeds: {
      ...{ corner: "cut", bar: "blocks", mark: "edge" },
      ...{ night: "#0b0a0b", panel: "#121012", top: "#191517" },
      ...{ main: ORANGE, line: "#6a6274" },
      ...{ text: "#f7f3ee", soft: "#cfc6cc", muted: "#978d97" },
      ...{ danger: "#ff4b3e", warning: "#ffb32e", success: LIME },
      ...{ cut: 0, glow: 0 },
      faces: { title: { face: "label", scale: 1.3 } },
    },
    ground: { form: "dots", mark: "#4a4250" },
    band: { fill: ORANGE, ink: "#1a0c00", mark: "none", markColor: ORANGE },
    built: {
      build: { ...all("fill"), row: "outline", close: "plate" },
      panel: { form: "ticks" },
      parts: {
        main: {
          ...{ rest: ORANGE, hover: "#ffa550", press: "#c96305" },
          ...{ chosen: ORANGE, ink: "#1a0c00", edge: "#1a0c00" },
        },
        action: {
          ...{ rest: "#3a343f", hover: "#524a59", press: "#28232c" },
          ...{ chosen: ORANGE, ink: "#f7f3ee", chosenInk: "#1a0c00" },
          edge: ORANGE,
        },
        arrow: { rest: "#3a343f", hover: "#524a59", ink: "#f7f3ee" },
        close: {
          ...{ rest: "#1a0c00", hover: "#4a2400", press: "#000000" },
          ...{ ink: ORANGE, line: "" },
        },
      },
    },
  },
  // Trade desks: cream bars, typed letters and a light that lies over the glass.
  trade: {
    seeds: {
      ...{ corner: "cut", bar: "plain", mark: "edge" },
      ...{ night: "#03141c", panel: "#06222d", top: "#0a3140" },
      ...{ main: SKY, line: CREAM },
      ...{ text: "#f6f1e2", soft: "#d9d2bd", muted: "#9fb0ae" },
      ...{ success: "#7ee2a8", danger: "#ff7d6e" },
      ...{ cut: 0, glow: 0, border: 1.5 },
      faces: {
        label: { face: "number", scale: 0.92, weight: 700 },
        body: { face: "number", scale: 0.92, weight: 700 },
        title: { face: "number", scale: 0.95, weight: 700 },
      },
    },
    ground: { form: "sheen", mark: "#2f8f9b" },
    band: { fill: CREAM, ink: "#0b2430", mark: "none", markColor: CREAM },
    built: {
      build: { ...all("flat"), main: "fill", action: "outline", tab: "fill" },
      panel: { form: "frame" },
      parts: {
        main: {
          ...{ rest: SKY, hover: "#a9dcfb", press: "#4a93c4" },
          ...{ chosen: SKY, ink: "#04222f", edge: "#04222f" },
        },
        tab: {
          ...{ rest: CREAM, hover: "#ffffff", press: "#cfc7ae" },
          ...{ chosen: SKY, ink: "#0b2430", chosenInk: "#04222f" },
          edge: SKY,
        },
        row: {
          ...{ hover: "#0f3b4b", press: "#082833", chosen: "#17506a" },
          ...{ ink: "#f6f1e2", chosenInk: "#ffffff", edge: SKY, line: "" },
        },
        arrow: { hover: "#0f3b4b", ink: SKY, line: "" },
        close: { hover: SKY, press: "#4a93c4", ink: "#0b2430", line: "" },
      },
    },
  },
};

const made = new Map<string, ScreenLook>();
/** What a page wears over the look of its theme. The same object every time. */
export function dressed(
  theme: ScreenTheme,
  page: PageLook,
  alert: ScreenAlert = false,
): ScreenLook {
  loadBuilds();
  const base = screenLook(theme, alert),
    { seeds, built, ...rest } = page;
  if (!alert)
    return {
      ...{ ...base, ...rest },
      skin: { ...(seeds ? skin(seeds) : base.skin), ...built },
    };
  // In danger the forms stay and the colours are those of the alarm.
  const { build, shape, panel } = built;
  return {
    ...base,
    ground: { form: "plain" },
    skin: {
      ...base.skin,
      ...{ build, shape, panel },
      ...(seeds && {
        faces: seeds.faces,
        frame: { ...skin(seeds).frame, borderWidth: 2 },
      }),
    },
  };
}
/** The look of a page on a glass. */
export function pageLook(
  theme: ScreenTheme,
  alert: ScreenAlert = false,
): ScreenLook {
  const page = PAGE_LOOKS[theme];
  if (!page) return screenLook(theme, alert);
  const key = `${theme}/${alert}`;
  let look = made.get(key);
  if (!look) made.set(key, (look = dressed(theme, page, alert)));
  return look;
}
