/**
 * The looks of the interface on screens in the world. A theme changes colours,
 * corners, light and letters, never where things are or what a colour means:
 * red is danger, yellow or orange a warning and green is good in all of them,
 * and health, shield, energy and stamina keep their own colour.
 * The game's own interface is `plain`; it has no skin.
 */
import { FACTION_EMBLEMS } from "@sidereal/content/faction-emblems";
import type { EmblemId } from "@sidereal/content/ship-prefab";
import type { ScreenTheme } from "@sidereal/content/world-screens";
import {
  type BarForm,
  type ControlPaint,
  type CornerForm,
  type MarkForm,
  type UiSkin,
} from "@sidereal/ui/theme";
import { mix } from "@sidereal/ui/theme-builds";

export { mix };

/** What the strip above a page carries beside its title. */
export type BandMark =
  | "none"
  | "line"
  | "checks"
  | "bars"
  | "scratches"
  | "studs"
  | "facets"
  /** Worn warning stripes with thin lines before them. */
  | "hazard"
  /** Arrows that run to the right: danger, for whoever does not see red. */
  | "arrows";

export interface ScreenLook {
  /** Undefined: the look of the game itself. */
  readonly skin?: UiSkin;
  /** The strip above a page. */
  readonly band: {
    readonly fill: string;
    readonly ink: string;
    /** The narrow line or the marks. */
    readonly mark: BandMark;
    readonly markColor: string;
    /** `plate`: only behind the title. `centre`: the title in the middle. */
    readonly form?: "plate" | "centre";
  };
  readonly emblem?: Exclude<EmblemId, "none"> | "medical";
  /** What lies behind a page: lighter at the top, one colour, fine dots, or a light
   * over the glass. */
  readonly ground?: {
    readonly form: "fade" | "plain" | "dots" | "sheen";
    readonly mark?: string;
  };
  /** Lines of an old picture tube. */
  readonly tube?: boolean;
  /** A text screen: one colour on black, frames of double lines, a cursor, and
   * lists that are typed out line by line. */
  readonly text?: boolean;
}

export interface Seeds {
  /** The darkest ground, the panel on it, and its lighter top. */
  readonly night: string;
  readonly panel: string;
  readonly top: string;
  /** What can be pressed, and the lines around things. */
  readonly main: string;
  readonly line: string;
  readonly text: string;
  readonly soft: string;
  readonly muted: string;
  readonly warning?: string;
  readonly danger?: string;
  readonly success?: string;
  readonly accent?: string;
  /** Corner of a panel; 0 is square. */
  readonly cut?: number;
  readonly corner?: CornerForm;
  readonly bar?: BarForm;
  readonly mark?: MarkForm;
  /** 0 is a screen without any glow. */
  readonly glow?: number;
  readonly border?: number;
  readonly faces?: UiSkin["faces"];
}

export function skin(s: Seeds): UiSkin {
  const warning = s.warning ?? "#ffd26d",
    danger = s.danger ?? "#ff6b7f",
    success = s.success ?? "#5fe0a4",
    cut = s.cut ?? 12,
    glow = s.glow ?? 1;
  const lit = (tone: string, label: string, strong = 1): ControlPaint => [
    mix(s.panel, tone, 0.24 * strong),
    mix(s.panel, tone, 0.4 * strong),
    mix(s.night, tone, 0.14 * strong),
    mix(s.panel, tone, 0.42 * strong),
    tone,
    label,
  ];
  const input = mix(s.night, s.panel, 0.45);
  return {
    colors: {
      background: s.night,
      panel: s.panel,
      raised: mix(s.panel, s.main, 0.16),
      input,
      border: s.line,
      primary: s.main,
      secondary: s.main,
      text: s.text,
      textSecondary: s.soft,
      textMuted: s.muted,
      danger,
      warning,
      success,
      signalRed: danger,
      signalGreen: success,
      signalYellow: warning,
      glow: mix(s.main, s.panel, 0.2),
      accent: s.accent ?? s.main,
    },
    surface: {
      panelTop: s.top,
      panel: s.panel,
      panelBottom: s.night,
      raised: mix(s.panel, s.main, 0.18),
      inset: mix(s.night, s.panel, 0.2),
      scrim: mix(s.night, "#000000", 0.4),
      windowOpacity: 1,
    },
    frame: {
      // A window that leans much would cross its own letters.
      panelCut: s.corner === "slant" ? Math.round(cut / 2) : cut,
      cornerCut: Math.round(cut * 0.66),
      topRightCut: cut,
      borderWidth: s.border ?? 1,
      corner: s.corner ?? "cut",
      bar: s.bar ?? "solid",
      mark: s.mark ?? "brackets",
    },
    glow: { rest: 0, soft: 4 * glow, active: 9 * glow, strong: 14 * glow },
    controls: {
      primary: lit(s.main, mix(s.main, s.text, 0.55)),
      secondary: [
        mix(s.panel, s.line, 0.14),
        mix(s.panel, s.line, 0.4),
        mix(s.night, s.line, 0.1),
        mix(s.panel, s.main, 0.34),
        s.line,
        s.text,
      ],
      ghost: [
        mix(s.night, s.panel, 0.55),
        mix(s.panel, s.line, 0.3),
        s.night,
        mix(s.panel, s.main, 0.34),
        mix(s.panel, s.line, 0.6),
        s.soft,
      ],
      danger: lit(danger, mix(danger, s.text, 0.75)),
      warning: lit(warning, mix(warning, s.text, 0.6)),
      success: lit(success, mix(success, s.text, 0.6)),
    },
    faces: s.faces,
  };
}

const MONO = { face: "number", scale: 1, weight: 700 } as const;
const typed: UiSkin["faces"] = {
  label: MONO,
  body: MONO,
  title: MONO,
  number: MONO,
};
const PLATE: UiSkin["faces"] = { title: { face: "label", scale: 1.3 } };
const CALM: UiSkin["faces"] = {
  title: { face: "body", scale: 1.05 },
};
/** One colour on black. What is chosen or the way on is a full block with dark
 * letters, as on the terminals of old. */
function terminal(p: {
  main: string;
  text: string;
  soft: string;
  line: string;
  night: string;
  warning: string;
  danger: string;
  success: string;
}): UiSkin {
  const made = skin({
      ...p,
      ...{ panel: mix(p.night, p.main, 0.07), top: mix(p.night, p.main, 0.1) },
      ...{ muted: mix(p.line, p.soft, 0.4), bar: "blocks", mark: "arrow" },
      ...{ cut: 0, glow: 0, border: 1.5, faces: typed },
    }),
    block = (tone: string): ControlPaint => [
      tone,
      mix(tone, "#ffffff", 0.3),
      mix(tone, "#000000", 0.25),
      mix(tone, "#ffffff", 0.2),
      tone,
      p.night,
    ];
  return {
    ...made,
    controls: {
      ...made.controls,
      ...{ primary: block(p.main), danger: block(p.danger) },
      ...{ warning: block(p.warning), success: block(p.success) },
    },
  };
}
const sign = (id: keyof typeof FACTION_EMBLEMS) => FACTION_EMBLEMS[id].emblem;

export const SCREEN_LOOKS: Readonly<Record<ScreenTheme, ScreenLook>> = {
  plain: {
    band: {
      fill: "#04265a",
      ink: "#f4faff",
      mark: "line",
      markColor: "#2fe6ff",
    },
  },
  // Ivory plates over deep navy, one crimson mark.
  federation: {
    skin: skin({
      ...{ mark: "double" },
      ...{ night: "#060c22", panel: "#0c1a42", top: "#16306e" },
      ...{ main: "#4fb2ff", line: "#4a6bb8" },
      ...{ text: "#fbf6ea", soft: "#c3cfee", muted: "#8c9bc6" },
      ...{ accent: "#e23a55", cut: 10 },
    }),
    band: {
      form: "plate",
      ...{ fill: "#f0e9d8", ink: "#101d47" },
      ...{ mark: "line", markColor: "#c8203f" },
    },
    emblem: sign("federation"),
  },
  // Old text terminals, in the orange of their lamps.
  riftjack: {
    skin: terminal({
      ...{ night: "#0d0300", main: "#ff7414", line: "#b04a0a" },
      ...{ text: "#ffa24d", soft: "#e8863a" },
      ...{ warning: "#ffd23a", danger: "#ff4a4a", success: "#ffc27a" },
    }),
    band: {
      ...{ fill: "#ff7414", ink: "#160500" },
      ...{ mark: "none", markColor: "#ff7414" },
    },
    emblem: sign("riftjack"),
    ...{ tube: true, text: true },
  },
  // Mining yellow on charcoal.
  industrial: {
    skin: skin({
      ...{ corner: "step", bar: "blocks", mark: "edge" },
      ...{ night: "#0f0f10", panel: "#1f1e1c", top: "#383328" },
      ...{ main: "#ffb71c", line: "#8a7440" },
      ...{ text: "#fff8e6", soft: "#dccb9c", muted: "#a3966f" },
      ...{ warning: "#ff8b3d", cut: 8, glow: 0.4, border: 2 },
      faces: PLATE,
    }),
    band: {
      ...{ fill: "#ffb71c", ink: "#17150f" },
      ...{ mark: "studs", markColor: "#4d3a08" },
    },
    emblem: sign("industrial"),
  },
  // Slate blue with narrow white bands.
  aegis: {
    skin: skin({
      ...{ corner: "fold", bar: "ticks", mark: "line" },
      ...{ night: "#0a1322", panel: "#152844", top: "#26436f" },
      ...{ main: "#9cc6ff", line: "#5679ad" },
      ...{ text: "#f6faff", soft: "#bfd2ee", muted: "#8aa0c2" },
      ...{ cut: 16, glow: 0.6 },
      faces: PLATE,
    }),
    band: {
      form: "plate",
      ...{ fill: "#3a5f97", ink: "#ffffff" },
      ...{ mark: "bars", markColor: "#ffffff" },
    },
    emblem: sign("aegis"),
  },
  // Shell white over mineral green.
  helix: {
    skin: skin({
      ...{ corner: "round", bar: "round", mark: "line" },
      ...{ night: "#031614", panel: "#07302b", top: "#0c4f47" },
      ...{ main: "#2ff0cf", line: "#2a8f80" },
      ...{ text: "#f3fffb", soft: "#a9e2d6", muted: "#74ab9f" },
      ...{ cut: 14 },
      faces: CALM,
    }),
    band: {
      form: "plate",
      ...{ fill: "#eef6f1", ink: "#063a33" },
      ...{ mark: "line", markColor: "#14b79d" },
    },
    emblem: sign("helix"),
  },
  // The same terminals with a warmer tube, bought and traded.
  corsair: {
    skin: terminal({
      ...{ night: "#0c0700", main: "#ffa51f", line: "#a5640c" },
      ...{ text: "#ffc766", soft: "#eaa440" },
      ...{ warning: "#ffe88a", danger: "#ff5a36", success: "#ffe0a0" },
    }),
    band: {
      ...{ fill: "#ffa51f", ink: "#170c00" },
      ...{ mark: "none", markColor: "#ffa51f" },
    },
    emblem: sign("corsair"),
    ...{ tube: true, text: true },
  },
  // Sage plates, pine frames, sand panels.
  verdant: {
    skin: skin({
      ...{ corner: "leaf", bar: "round", mark: "edge" },
      ...{ night: "#081408", panel: "#163018", top: "#284f27" },
      ...{ main: "#b7ee4f", line: "#5f8f45" },
      ...{ text: "#fbf8e8", soft: "#cfdcae", muted: "#97a97d" },
      ...{ warning: "#ffb84d", cut: 20, glow: 0.5 },
      faces: CALM,
    }),
    band: {
      ...{ fill: "#9ab873", ink: "#12270f" },
      ...{ mark: "line", markColor: "#efe0b4" },
    },
    emblem: sign("verdant"),
  },
  // Satin violet over ink, magenta only on small things.
  umbra: {
    skin: skin({
      ...{ corner: "slant", bar: "thin", mark: "line" },
      ...{ night: "#0b0618", panel: "#22113f", top: "#3f1f70" },
      ...{ main: "#c79bff", line: "#7550b5" },
      ...{ text: "#fbf3ff", soft: "#d3bdf0", muted: "#9d86c0" },
      ...{ accent: "#ff4fb8", cut: 14 },
    }),
    band: {
      form: "plate",
      ...{ fill: "#5b2aa6", ink: "#ffffff" },
      ...{ mark: "line", markColor: "#ff4fb8" },
    },
    emblem: sign("umbra"),
  },
  // Near-black navy and white, one band of checks.
  security: {
    skin: skin({
      ...{ bar: "blocks", mark: "edge" },
      ...{ night: "#04070f", panel: "#0d1730", top: "#1a2d66" },
      ...{ main: "#dfe9ff", line: "#5c74a8" },
      ...{ text: "#ffffff", soft: "#bccbea", muted: "#8696ba" },
      ...{ cut: 0, glow: 0.3 },
      faces: PLATE,
    }),
    band: {
      form: "plate",
      ...{ fill: "#0a1226", ink: "#ffffff" },
      ...{ mark: "checks", markColor: "#eef3fb" },
    },
    emblem: sign("security"),
  },
  // Carbon, tone on tone, a little copper.
  covert: {
    skin: skin({
      ...{ bar: "thin", mark: "arrow" },
      ...{ night: "#07080a", panel: "#14161b", top: "#23262e" },
      ...{ main: "#e0925a", line: "#565d6b" },
      ...{ text: "#e8ebf2", soft: "#a9b2c2", muted: "#7e8797" },
      ...{ cut: 2, glow: 0 },
      faces: { title: { face: "label", scale: 1.15 } },
    }),
    band: {
      ...{ fill: "#1b1e25", ink: "#cfd5e0" },
      ...{ mark: "none", markColor: "#e0925a" },
    },
    emblem: sign("covert"),
  },
  // Pearl lavender, aubergine recesses, thin gold, always symmetrical.
  aurelian: {
    skin: skin({
      ...{ corner: "scoop", bar: "thin", mark: "gem" },
      ...{ night: "#13071f", panel: "#331548", top: "#5c2b7a" },
      ...{ main: "#ffd560", line: "#a87fc4" },
      ...{ text: "#fff6ff", soft: "#e4c6f2", muted: "#ad8dc0" },
      ...{ warning: "#ff9f5a", accent: "#ff8ee0", cut: 20 },
      faces: CALM,
    }),
    band: {
      form: "centre",
      ...{ fill: "#d9c4ec", ink: "#3a1454" },
      ...{ mark: "line", markColor: "#d9a520" },
    },
    emblem: sign("aurelian"),
  },
  // Porcelain with deep petrol seams, edges like crystal.
  crystalline: {
    skin: skin({
      ...{ corner: "fold", bar: "slant", mark: "gem" },
      ...{ night: "#02151b", panel: "#05313d", top: "#0a5666" },
      ...{ main: "#5cf5e4", line: "#2f94a3" },
      ...{ text: "#f2ffff", soft: "#a9e4ea", muted: "#73aab4" },
      ...{ cut: 22 },
      faces: PLATE,
    }),
    band: {
      form: "centre",
      ...{ fill: "#dff2f3", ink: "#05313d" },
      ...{ mark: "facets", markColor: "#4fd8cf" },
    },
    emblem: sign("crystalline"),
  },
  // An old terminal: one colour, typed letters, no pictures of light.
  amber: {
    skin: skin({
      ...{ bar: "blocks", mark: "arrow" },
      ...{ night: "#0d0600", panel: "#1c0f00", top: "#2b1700" },
      ...{ main: "#ffb000", line: "#9a6200" },
      ...{ text: "#ffc845", soft: "#e09a1e", muted: "#a8741c" },
      ...{ warning: "#ffe08a", danger: "#ff6a3c", success: "#ffd76a" },
      ...{ cut: 0, glow: 1.3, faces: typed },
    }),
    band: {
      ...{ fill: "#ffb000", ink: "#1c0f00" },
      ...{ mark: "none", markColor: "#ffb000" },
    },
    tube: true,
  },
  // White rooms: a light page, dark letters.
  medical: {
    skin: skin({
      ...{ corner: "round", bar: "round", mark: "edge" },
      ...{ night: "#d5e9e8", panel: "#eef7f6", top: "#ffffff" },
      ...{ main: "#007f73", line: "#7fb7b1" },
      ...{ text: "#0a2b32", soft: "#2f5a62", muted: "#5d7f86" },
      ...{ warning: "#a85b00", danger: "#c41f3e", success: "#0a7d3f" },
      ...{ cut: 12, glow: 0, faces: CALM },
    }),
    band: {
      ...{ fill: "#00897c", ink: "#ffffff" },
      ...{ mark: "line", markColor: "#8ff0d8" },
    },
    emblem: "medical",
  },
  // Machines of works that belong to nobody in particular.
  works: {
    skin: skin({
      ...{ bar: "blocks", mark: "edge" },
      ...{ night: "#0b0a0b", panel: "#1a171a", top: "#2a2429" },
      ...{ main: "#ff8a1f", line: "#6a6274" },
      ...{ text: "#f7f3ee", soft: "#cfc6cc", muted: "#978d97" },
      ...{ success: "#c6f22e", cut: 0, glow: 0 },
      faces: PLATE,
    }),
    band: {
      ...{ fill: "#b3231f", ink: "#ffffff" },
      ...{ mark: "none", markColor: "#ff8a1f" },
    },
  },
  // Desks where goods change hands.
  trade: {
    skin: skin({
      ...{ bar: "plain", mark: "arrow" },
      ...{ night: "#03141c", panel: "#06222d", top: "#0a3140" },
      ...{ main: "#7cc4f2", line: "#efe8d3" },
      ...{ text: "#f6f1e2", soft: "#d9d2bd", muted: "#9fb0ae" },
      ...{ cut: 0, glow: 0 },
    }),
    band: {
      ...{ fill: "#efe8d3", ink: "#0b2430" },
      ...{ mark: "none", markColor: "#efe8d3" },
    },
  },
  // No name, no emblem: a patched box behind a crate.
  market: {
    skin: skin({
      ...{ bar: "hatch", mark: "arrow" },
      ...{ night: "#080907", panel: "#151811", top: "#22281a" },
      ...{ main: "#dcff3a", line: "#6d7a3c" },
      ...{ text: "#f4f7e4", soft: "#bfc99a", muted: "#8b946f" },
      ...{ warning: "#ff9d3c", danger: "#ff4d5a", cut: 0, glow: 0.8 },
      faces: typed,
    }),
    band: {
      ...{ fill: "#151811", ink: "#dcff3a" },
      ...{ mark: "scratches", markColor: "#dcff3a" },
    },
  },
};
/** `warning`: something happened close by, amber with dark letters. `true`: danger. */
export type ScreenAlert = boolean | "warning";
const ALARMS = {
  danger: {
    seeds: {
      ...{ night: "#2a0006", panel: "#5e0312", top: "#96061f" },
      ...{ main: "#ffffff", line: "#ff7480" },
      ...{ text: "#ffffff", soft: "#ffd3d6", muted: "#f0a5ab" },
      ...{ danger: "#ffb3ba", warning: "#ffe04a", success: "#8dffc4" },
    },
    band: { fill: "#ee1230", ink: "#ffffff", markColor: "#ffffff" },
  },
  warning: {
    seeds: {
      ...{ night: "#e08a00", panel: "#f5a30f", top: "#ffb52c" },
      ...{ main: "#2a1a00", line: "#5a3a00" },
      ...{ text: "#140c00", soft: "#2f1e00", muted: "#5a3d08" },
      ...{ danger: "#a3000c", warning: "#7a1d00", success: "#0b4d20" },
    },
    band: { fill: "#140c00", ink: "#ffb52c", markColor: "#ffb52c" },
  },
} as const;
const alerts = new Map<string, ScreenLook>();
/** A theme in danger: its corners, bars and letters stay, everything else is red
 * and white, and arrows run along the strip. */
function alertLook(theme: ScreenTheme, kind: keyof typeof ALARMS): ScreenLook {
  const key = `${theme}/${kind}`,
    known = alerts.get(key);
  if (known) return known;
  const { skin: worn, emblem, tube, text } = SCREEN_LOOKS[theme],
    { frame, faces } = worn ?? {},
    { corner } = frame ?? {},
    { seeds, band } = ALARMS[kind];
  const made: ScreenLook = {
    ...{ emblem, tube, text },
    skin: skin({
      ...seeds,
      cut: (frame?.panelCut ?? 12) * (corner === "slant" ? 2 : 1),
      ...{ corner, bar: frame?.bar, mark: frame?.mark, faces },
      ...{ border: 2, glow: 0 },
    }),
    band: { ...band, mark: "arrows" },
  };
  alerts.set(key, made);
  return made;
}
export const screenLook = (
  theme: ScreenTheme,
  alert: ScreenAlert = false,
): ScreenLook =>
  alert
    ? alertLook(theme, alert === "warning" ? "warning" : "danger")
    : SCREEN_LOOKS[theme];
