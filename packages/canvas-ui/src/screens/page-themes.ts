/**
 * How the pages on a glass are built in each theme: its ground, its panels and its
 * controls. Everything is drawn from the strip downwards, so that head and body look
 * like one hand. Signs and boards on the walls keep the looks of `themes.ts`.
 */
import type { ScreenTheme } from "@sidereal/content/world-screens";
import { type PartPaint, type UiSkin, uiTheme } from "@sidereal/ui/theme";
import {
  contrast,
  firstReadable,
  mix,
  readable,
} from "@sidereal/ui/theme-builds";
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
/** A solid block: brighter under the pointer, darker when pressed. */
const block = (
  rest: string,
  ink: string,
  more: Partial<PartPaint> = {},
): Partial<PartPaint> => ({
  ...{ rest, ink, chosenInk: ink, edge: ink, line: "" },
  ...{ hover: mix(rest, "#ffffff", 0.28), press: mix(rest, "#000000", 0.28) },
  ...{ chosen: mix(rest, "#ffffff", 0.18), ...more },
});
/** Letters alone, on a ground only when they are used. */
const bare = (
  hover: string,
  ink: string,
  more: Partial<PartPaint> = {},
): Partial<PartPaint> => ({
  ...{ rest: "", hover, press: mix(hover, "#000000", 0.3), chosen: hover },
  ...{ ink, chosenInk: ink, edge: ink, line: "", ...more },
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
    build: { ...all("fill"), main: "plate", close: "flat" },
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
      tab: block("#213678", "#fdf9ee", {
        ...{ hover: "#2f499a", press: "#16265a" },
        ...{ chosen: IVORY, chosenInk: NAVY, edge: CRIMSON },
      }),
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
  SKY = "#7cc4f2",
  SHELL = "#eef6f1",
  MOSS = "#063a33",
  TEAL = "#007a6e",
  COPPER = "#e0925a",
  PINE = "#12270f",
  PLUM = "#3a1454",
  GOLD = "#ffd560";
const CALM: UiSkin["faces"] = { title: { face: "body", scale: 1.05 } },
  PLATE_LETTERS: UiSkin["faces"] = { title: { face: "label", scale: 1.3 } };

const PAGE_LOOKS: Readonly<Record<Exclude<ScreenTheme, "plain">, PageLook>> = {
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
      build: { ...all("fill"), row: "flat" },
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
        tab: block("#4a4024", YELLOW, {
          ...{ chosen: YELLOW, chosenInk: PITCH, edge: PITCH },
        }),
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
        tab: block("#3a343f", "#f7f3ee", {
          ...{ chosen: "#121012", chosenInk: ORANGE, edge: ORANGE },
        }),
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
  // Shell white over mineral green: nothing has a corner.
  helix: {
    seeds: {
      ...{ corner: "round", bar: "round", mark: "edge" },
      ...{ night: "#042823", panel: "#063a33", top: "#084a41" },
      ...{ main: "#2ff0cf", line: "#3f9d8f" },
      ...{ text: "#f6fffc", soft: "#b9ebe0", muted: "#83bbaf" },
      ...{ cut: 14, glow: 0, faces: CALM },
    },
    ground: { form: "plain" },
    built: {
      build: { ...all("fill"), close: "flat" },
      shape: { main: "pill", action: "pill", tab: "square", arrow: "pill" },
      panel: { form: "fill" },
      parts: {
        main: block(SHELL, MOSS, { edge: "#0b8f79" }),
        action: block("#10695c", "#f6fffc", { chosen: SHELL, chosenInk: MOSS }),
        row: block("#0b5046", "#d9f7f0", {
          ...{ chosen: SHELL, chosenInk: MOSS, edge: "#0b8f79" },
        }),
        tab: block("#d3e6df", MOSS, { chosen: "#14b79d", edge: MOSS }),
        arrow: block("#10695c", "#f6fffc"),
        close: bare("#10695c", "#f6fffc"),
      },
    },
  },
  // Satin violet with a light across it. Magenta is a thread, never a surface.
  umbra: {
    seeds: {
      ...{ corner: "slant", bar: "thin", mark: "edge" },
      ...{ night: "#0b0518", panel: "#170a2e", top: "#2a1254" },
      ...{ main: "#c79bff", line: "#7550b5", accent: "#ff4fb8" },
      ...{ text: "#fdf7ff", soft: "#dac8f4", muted: "#a690c9" },
      ...{ cut: 14, glow: 0 },
    },
    ground: { form: "sheen", mark: "#5b2aa6" },
    built: {
      build: { ...all("fill"), row: "flat", close: "flat", arrow: "flat" },
      shape: { main: "tail", action: "tail", row: "tail", arrow: "square" },
      panel: { form: "line" },
      parts: {
        main: block("#7a3fd6", "#ffffff", {
          ...{ edge: "#ffffff", line: "#ff4fb8" },
        }),
        action: block("#3a1d6e", "#fdf7ff", { chosen: "#7a3fd6" }),
        row: bare("#2c1457", "#dac8f4", {
          ...{ chosen: "#5b2aa6", chosenInk: "#ffffff" },
          ...{ edge: "#ff4fb8", line: "#3d2370" },
        }),
        tab: block("#2c1457", "#fdf7ff", {
          ...{ chosen: "#5b2aa6", edge: "#ff4fb8" },
        }),
        arrow: bare("#3a1d6e", "#e3ccff"),
        close: bare("#5b2aa6", "#ffffff"),
      },
    },
  },
  // White rooms, white cards, one green. The lightest of all pages.
  medical: {
    seeds: {
      ...{ corner: "round", bar: "round", mark: "edge" },
      ...{ night: "#dcedeb", panel: "#e4f2f0", top: "#eef8f6" },
      ...{ main: TEAL, line: "#8fc0ba" },
      ...{ text: "#08262c", soft: "#24505a", muted: "#48707a" },
      ...{ warning: "#8f4a00", danger: "#b3142f", success: "#07693a" },
      ...{ cut: 12, glow: 0, faces: CALM },
    },
    ground: { form: "plain" },
    band: {
      ...{ fill: TEAL, ink: "#ffffff", mark: "line", markColor: "#8ff0d8" },
    },
    built: {
      build: { ...all("fill"), close: "flat" },
      shape: { tab: "square" },
      panel: { form: "open" },
      parts: {
        main: block(TEAL, "#ffffff"),
        // On the page and on a white card.
        action: block("#b3e0d9", "#08262c", {
          ...{ hover: "#d3f0eb", press: "#93cdc4" },
          ...{ chosen: TEAL, chosenInk: "#ffffff", edge: TEAL },
        }),
        row: block("#ffffff", "#24505a", {
          ...{ hover: "#c2e5e0", press: "#a4d3cd" },
          ...{ chosen: TEAL, chosenInk: "#ffffff", edge: "#8ff0d8" },
        }),
        tab: block("#c2e5e0", "#08262c", { chosen: "#ffffff", edge: TEAL }),
        arrow: block("#b3e0d9", "#08262c", {
          ...{ hover: "#d3f0eb", press: "#93cdc4" },
        }),
        close: bare("#00695f", "#ffffff"),
      },
    },
  },
  // The plainest of all: white on nearly black, straight edges, nothing to look at.
  security: {
    seeds: {
      ...{ corner: "cut", bar: "plain", mark: "edge" },
      ...{ night: "#050914", panel: "#0a1226", top: "#101b38" },
      ...{ main: "#ffffff", line: "#4d6398" },
      ...{ text: "#ffffff", soft: "#c8d4ee", muted: "#94a4c6" },
      ...{ cut: 0, glow: 0, faces: PLATE_LETTERS },
    },
    ground: { form: "plain" },
    built: {
      build: { ...all("fill"), row: "flat", close: "flat", arrow: "flat" },
      shape: { main: "square", action: "square", row: "square" },
      panel: { form: "line" },
      parts: {
        main: block("#ffffff", "#0a1226", { hover: "#c9d6f5" }),
        action: block("#24375f", "#ffffff", {
          ...{ chosen: "#ffffff", chosenInk: "#0a1226" },
        }),
        row: bare("#1a2a50", "#c8d4ee", {
          ...{ chosen: "#ffffff", chosenInk: "#0a1226" },
          ...{ edge: "#2f62d9", line: "#2a3c69" },
        }),
        tab: block("#1a2a50", "#ffffff", {
          ...{ chosen: "#ffffff", chosenInk: "#0a1226", edge: "#2f62d9" },
        }),
        arrow: bare("#24375f", "#ffffff"),
        close: bare("#24375f", "#ffffff"),
      },
    },
  },
  // Carbon on carbon. Copper only where something leads on.
  covert: {
    seeds: {
      ...{ corner: "cut", bar: "thin", mark: "edge" },
      ...{ night: "#0b0c0f", panel: "#121419", top: "#191c22" },
      ...{ main: COPPER, line: "#4a5160" },
      ...{ text: "#eef0f5", soft: "#b4bccb", muted: "#8b93a3" },
      ...{ cut: 2, glow: 0 },
      faces: { title: { face: "label", scale: 1.15 } },
    },
    ground: { form: "plain" },
    built: {
      build: { ...all("flat"), main: "fill" },
      shape: { main: "square", row: "square", action: "square" },
      panel: { form: "open" },
      parts: {
        main: block(COPPER, "#160b03"),
        action: bare("#2a2e37", "#eef0f5", { line: "#4a5160", edge: COPPER }),
        row: bare("#1d2027", "#b4bccb", {
          ...{ chosen: "#262a33", chosenInk: "#ffffff" },
          ...{ edge: COPPER, line: "#22262e" },
        }),
        tab: bare("#2a2e37", "#eef0f5", { chosen: "#2a2e37", edge: COPPER }),
        arrow: bare("#2a2e37", "#eef0f5"),
        close: bare("#2a2e37", "#cfd5e0"),
      },
    },
  },
  // Sage and sand, cut like leaves.
  verdant: {
    seeds: {
      ...{ corner: "leaf", bar: "round", mark: "edge" },
      ...{ night: "#0c1f0d", panel: "#132c14", top: "#1c3d1c" },
      ...{ main: "#b7ee4f", line: "#5f8f45" },
      ...{ text: "#fdfae9", soft: "#dbe5bd", muted: "#a3b588" },
      ...{ warning: "#ffb84d", cut: 20, glow: 0, faces: CALM },
    },
    ground: { form: "plain" },
    built: {
      build: { ...all("fill"), close: "flat" },
      shape: { tab: "square" },
      panel: { form: "open" },
      parts: {
        main: block("#efe0b4", PINE, { edge: "#4c7a2d" }),
        action: block("#3f6a35", "#fdfae9", {
          ...{ chosen: "#efe0b4", chosenInk: PINE, edge: "#4c7a2d" },
        }),
        row: block("#25491f", "#dbe5bd", {
          ...{ chosen: "#9ab873", chosenInk: PINE, edge: "#2f5c1f" },
        }),
        tab: block("#c3d6a6", PINE, { chosen: "#efe0b4", edge: "#4c7a2d" }),
        arrow: block("#3f6a35", "#fdfae9"),
        close: bare("#c3d6a6", PINE),
      },
    },
  },
  // Lavender plates and thin gold, the same on both sides.
  aurelian: {
    seeds: {
      ...{ corner: "scoop", bar: "thin", mark: "gem" },
      ...{ night: "#1c0a2a", panel: "#29103b", top: "#3d1a57" },
      ...{ main: GOLD, line: "#c9a24a", accent: "#ff8ee0" },
      ...{ text: "#fff8ff", soft: "#e8d0f4", muted: "#b99bcc" },
      ...{ warning: "#ff9f5a", cut: 20, glow: 0, faces: CALM },
    },
    ground: { form: "sheen", mark: "#6b3590" },
    built: {
      build: { ...all("fill"), row: "flat", close: "flat", arrow: "flat" },
      panel: { form: "line" },
      parts: {
        main: block("#d9c4ec", PLUM, { edge: "#8b2fb0", line: GOLD }),
        action: block("#4a2168", "#fff8ff", {
          ...{ chosen: "#d9c4ec", chosenInk: PLUM, edge: GOLD },
        }),
        row: bare("#4a2168", "#e8d0f4", {
          ...{ chosen: "#d9c4ec", chosenInk: PLUM },
          ...{ edge: "#8b2fb0", line: "#8a6a2a" },
        }),
        tab: block("#c3a9db", PLUM, { chosen: GOLD, edge: PLUM }),
        arrow: bare("#4a2168", GOLD),
        close: bare("#b795d3", PLUM),
      },
    },
  },
  // Porcelain in petrol, held together by thin bright seams.
  crystalline: {
    seeds: {
      ...{ corner: "fold", bar: "slant", mark: "gem" },
      ...{ night: "#02181f", panel: "#04252f", top: "#073b49" },
      ...{ main: "#5cf5e4", line: "#3aa6b4" },
      ...{ text: "#f4ffff", soft: "#b9ebf0", muted: "#82b8c1" },
      ...{ cut: 18, glow: 0, faces: PLATE_LETTERS },
    },
    ground: { form: "sheen", mark: "#0e6f80" },
    built: {
      build: { ...all("outline"), main: "plate", tab: "fill", close: "flat" },
      panel: { form: "ticks" },
      parts: {
        main: block("#dff2f3", "#05313d", { edge: "#0e8f8a" }),
        tab: block("#bfe0e3", "#05313d", { chosen: "#5cf5e4" }),
        close: bare("#bfe0e3", "#05313d"),
      },
    },
  },
  // Terminals. Every word stands between brackets until it is used, then it is a block.
  riftjack: {
    built: {
      build: { ...all("typed"), main: "fill", close: "flat" },
      shape: { main: "square", action: "square", row: "square" },
      panel: { form: "line" },
      parts: {
        main: block("#ff7414", "#160500"),
        close: bare("#a33f00", "#160500"),
      },
    },
  },
  corsair: {
    built: {
      build: { ...all("typed"), main: "fill", row: "flat", close: "flat" },
      shape: { main: "square", action: "square", row: "square" },
      panel: { form: "ticks" },
      parts: {
        main: block("#ffa51f", "#170c00"),
        close: bare("#a86400", "#170c00"),
        row: bare("#3a2400", "#ffc766", {
          ...{ chosen: "#ffa51f", chosenInk: "#170c00", edge: "#170c00" },
          line: "#5e3a06",
        }),
      },
    },
  },
  amber: {
    ground: { form: "plain" },
    built: {
      build: { ...all("fill"), row: "flat", close: "flat", arrow: "flat" },
      shape: { main: "square", action: "square", row: "square" },
      panel: { form: "line" },
      parts: {
        main: block("#ffb000", "#1c0f00"),
        action: block("#4a2f00", "#ffc845", {
          ...{ chosen: "#ffb000", chosenInk: "#1c0f00" },
        }),
        row: bare("#3a2400", "#ffc845", {
          ...{ chosen: "#ffb000", chosenInk: "#1c0f00", edge: "#1c0f00" },
          line: "#5e3d00",
        }),
        tab: block("#4a2f00", "#ffc845", {
          ...{ chosen: "#ffe08a", chosenInk: "#1c0f00" },
        }),
        arrow: bare("#4a2f00", "#ffb000"),
        close: bare("#b07800", "#1c0f00"),
      },
    },
  },
  // A patched box: some of it is only scratched into the paint.
  market: {
    ground: { form: "plain" },
    built: {
      build: { ...all("typed"), main: "fill", row: "flat", close: "flat" },
      shape: { main: "square", row: "square" },
      panel: { form: "ticks" },
      parts: {
        main: block("#dcff3a", "#151811"),
        row: bare("#2a3018", "#e4ecc8", {
          ...{ chosen: "#dcff3a", chosenInk: "#151811", edge: "#151811" },
          line: "#3b4422",
        }),
        close: bare("#3b4422", "#dcff3a"),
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
  const { shape, panel } = built,
    { colors = {}, surface = {} } = base.skin!,
    build: UiSkin["build"] = {
      ...built.build,
      ...{ main: "plate", close: "flat" },
      // Letters in red, amber and green need the bare ground of an alarm.
      ...(built.build?.row === "typed" ? {} : { row: "flat", tab: "fill" }),
    },
    edge = firstReadable(
      [base.band.fill, "#ffffff"],
      ...([colors.primary!, 3] as const),
    ),
    used = { chosen: colors.primary, chosenInk: surface.panel, edge },
    parts: Build["parts"] = {
      main: block(colors.primary!, surface.panel!),
      action: used,
      row: used,
      tab: used,
      close: bare(surface.panel!, base.band.ink),
      arrow: { line: "" },
    };
  return {
    ...base,
    ground: { form: "plain" },
    skin: {
      ...base.skin,
      ...{ build, shape, panel, parts },
      ...(seeds && {
        faces: seeds.faces,
        frame: { ...skin(seeds).frame, borderWidth: 2 },
      }),
    },
  };
}
/** What a theme with dark letters wears on a map: its own colours turned round. */
const night = (seeds: Seeds, rest: string, ink: string): UiSkin => {
  const paint = block(rest, ink),
    base = skin(seeds);
  return {
    ...base,
    build: { ...all("fill"), close: "flat" },
    panel: { form: "fill" },
    parts: { main: paint, action: paint, arrow: paint, tab: paint },
  };
};
const DARK: Partial<Record<ScreenTheme, UiSkin>> = {
  industrial: night(
    {
      ...{ corner: "cut", bar: "blocks", mark: "edge", cut: 0, glow: 0 },
      ...{ night: PITCH, panel: "#241e0f", top: "#2f2713", main: YELLOW },
      ...{
        line: "#a67c14",
        text: "#fff3cf",
        soft: "#e8cd85",
        muted: "#bfa566",
      },
    },
    YELLOW,
    PITCH,
  ),
  medical: night(
    {
      ...{ corner: "round", bar: "round", mark: "edge", cut: 12, glow: 0 },
      ...{ night: "#06201f", panel: "#0a2f2d", top: "#0d3b38" },
      ...{ main: "#8ff0d8", line: "#3f9d8f" },
      ...{ text: "#f2fffd", soft: "#bfe6e0", muted: "#8fbdb6" },
    },
    "#b3e0d9",
    "#08262c",
  ),
};
/** The same look for the windows of a ship or a station: the title stands on the plate
 * of the head strip. */
export function windowSkin(theme: ScreenTheme): UiSkin | undefined {
  const { skin, band } = pageLook(theme);
  if (theme === "plain" || !skin) return undefined;
  const { panel: ground = "", inset } = skin.surface!,
    { text = "", border = "" } = skin.colors!,
    // Cards, slots and fields have no border here, so they stand out by their ground.
    stands = (own: string | undefined, by: number) =>
      own && contrast(own, text) >= 4.5 && contrast(own, ground) >= 1.12
        ? own
        : mix(ground, border, by),
    colors = {
      ...skin.colors,
      input: stands(skin.parts?.row?.rest, 0.22),
      raised: stands(skin.parts?.action?.rest, 0.4),
      // Those of the game are for a dark ground.
      energy: readable(uiTheme.colors.energy, ground, 3),
      shield: readable(uiTheme.colors.shield, ground, 3),
      stamina: readable(uiTheme.colors.stamina, ground, 3),
      health: readable(uiTheme.colors.health, ground, 3),
      accent: readable(
        skin.colors!.accent ?? text,
        mix(ground, border, 0.2),
        4.5,
      ),
    };
  return {
    ...{ ...skin, colors },
    surface: { ...skin.surface, inset: inset ?? ground },
    // A typed row has no ground of its own that could turn red when a part is broken.
    ...(skin.build?.row === "typed" && {
      build: { ...skin.build, row: "flat" as const },
    }),
    dark:
      DARK[theme] ??
      // White on a map is grey: what is drawn there has the blue of the page.
      (theme === "federation" || theme === "security"
        ? { ...skin, colors: { ...skin.colors, primary: "#7d9dff" } }
        : undefined),
    panel: {
      ...{ ...skin.panel, head: band.fill, headInk: band.ink },
      ...{ headLine: band.markColor, window: skin.surface?.panel },
    },
  };
}
/** The look of a page on a glass. */
export function pageLook(
  theme: ScreenTheme,
  alert: ScreenAlert = false,
): ScreenLook {
  // The game's own look has no other build.
  if (theme === "plain") return screenLook(theme, alert);
  const key = `${theme}/${alert}`;
  let look = made.get(key);
  if (!look) made.set(key, (look = dressed(theme, PAGE_LOOKS[theme], alert)));
  return look;
}
