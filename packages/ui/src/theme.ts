/** Rendering-independent UI contract used by DOM, canvas and the auth theme. */
export const uiTheme = {
  colors: {
    background: "#02091b",
    panel: "#051736",
    raised: "#102947",
    input: "#091a30",
    border: "#1c81c6",
    primary: "#2fe6ff",
    secondary: "#2fe6ff",
    text: "#f4faff",
    textSecondary: "#9ccbf2",
    textMuted: "#7f9fc4",
    danger: "#ff8eaa",
    warning: "#ffd26d",
    success: "#74dcbb",
    glow: "#169bff",
    signalRed: "#ff534f",
    signalGreen: "#55ff85",
    signalYellow: "#ffda48",
    // Vital and power meters keep one colour each across every screen.
    health: "#ff4b74",
    shield: "#19adfb",
    energy: "#ffd36a",
    stamina: "#2cf0a6",
    // A small highlight for captions and loading marks, never for a status.
    accent: "#d23bff",
  },
  fonts: {
    body: 'Barlow, "Segoe UI", sans-serif',
    title: '"Barlow Condensed", Barlow, "Segoe UI", sans-serif',
  },
  frame: {
    cornerCut: 8,
    topRightCut: 12,
    panelCut: 12,
    borderWidth: 1,
    focusWidth: 2,
  },
  /** Multiples of 4, so neighbouring components share one rhythm. */
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  type: {
    caption: 12,
    small: 13,
    body: 15,
    label: 16,
    heading: 18,
    title: 24,
    display: 32,
  },
  /** Letter spacing in pixels for uppercase section titles and captions. */
  tracking: { heading: 0.8, caption: 2 },
  /** Control heights. Touch raises every one of them to at least `touch`. */
  control: { sm: 28, md: 36, lg: 44, xl: 54, touch: 44 },
  /** Shadow blur. Only the active element glows. */
  glow: { rest: 0, soft: 4, active: 9, strong: 14 },
  /** Milliseconds. */
  motion: { fast: 110, base: 180, slow: 320, spin: 900, pulse: 1600 },
  /** Fills that sit under text. Panels let the scene show through slightly. */
  surface: {
    panelTop: "#04265a",
    panel: "#01143d",
    panelBottom: "#000c2b",
    raised: "#04306a",
    inset: "#010b24",
    scrim: "#010615",
    windowOpacity: 0.97,
  },
} as const;

export type UiColor = keyof typeof uiTheme.colors;

/** Shared window and card shell, in logical pixels for both adapters.
 * `accents` run top-left, bottom-right, top-right, bottom-left. */
export function panelFrameGeometry(width: number, height: number) {
  const w = Math.max(0, Number.isFinite(width) ? width : 0);
  const h = Math.max(0, Number.isFinite(height) ? height : 0);
  // Small cards keep the control chamfer; a window needs a larger one to read.
  const target =
    Math.min(w, h) >= 120 ? uiTheme.frame.panelCut : uiTheme.frame.cornerCut;
  const cut = Math.min(target, w / 4, h / 4);
  const across = Math.min(40, w / 3);
  const down = Math.min(30, h / 3);
  return {
    outline: [
      [cut, 0],
      [w - cut, 0],
      [w, cut],
      [w, h - cut],
      [w - cut, h],
      [cut, h],
      [0, h - cut],
      [0, cut],
    ],
    accents: [
      [
        [0, down],
        [0, cut],
        [cut, 0],
        [across, 0],
      ],
      [
        [w - across, h],
        [w - cut, h],
        [w, h - cut],
        [w, h - down],
      ],
      [
        [w - across, 0],
        [w - cut, 0],
        [w, cut],
        [w, down],
      ],
      [
        [0, h - down],
        [0, h - cut],
        [cut, h],
        [across, h],
      ],
    ],
  };
}

export type ControlVariant =
  "primary" | "secondary" | "ghost" | "danger" | "warning" | "success";
export type ControlState = {
  variant?: ControlVariant;
  disabled?: boolean;
  pending?: boolean;
  selected?: boolean;
  focused?: boolean;
  hovered?: boolean;
  pressed?: boolean;
};

/** Rest, hover, pressed and selected fills, the rim, and the label colour. */
const controlPaint: Record<
  ControlVariant,
  readonly [string, string, string, string, string, string]
> = {
  primary: ["#04306a", "#07478f", "#021d45", "#064590", "#2fe6ff", "#5cedff"],
  secondary: ["#02183f", "#06306a", "#010f2b", "#053878", "#1c81c6", "#f4faff"],
  ghost: ["#010f2d", "#052a5c", "#010b22", "#053878", "#175285", "#b9daf5"],
  danger: ["#430a24", "#6a1033", "#2a0617", "#6d1236", "#ff5b78", "#ffe3e8"],
  warning: ["#3a2710", "#5c3f17", "#251808", "#614317", "#ffd26d", "#fff1cf"],
  success: ["#053a36", "#0a5a4e", "#03251f", "#0b5e50", "#48eba6", "#dcfff0"],
};

/** States compose: the variant's hue survives selection, focus and pending. */
export function resolveControlStyle(state: ControlState = {}) {
  const c = uiTheme.colors;
  const variant = state.variant ?? "primary";
  const accent = variant === "ghost" ? c.textSecondary : c[variant];
  const inactive = !!(state.disabled || state.pending);
  const lit = !!(state.selected || state.hovered || state.pressed);
  const [rest, hover, press, selected, edge, label] = controlPaint[variant];
  // Neutral controls light up in the interface cyan; status controls keep their hue.
  const neutral = variant === "secondary" || variant === "ghost";
  const rim = neutral && lit && !inactive ? c.primary : edge;
  return {
    fill: state.disabled
      ? uiTheme.surface.inset
      : state.pressed && !inactive
        ? press
        : state.selected
          ? selected
          : state.hovered && !inactive
            ? hover
            : rest,
    border: variant === "ghost" && !lit ? c.border : accent,
    text: state.disabled
      ? c.textMuted
      : state.pending
        ? controlPaint.ghost[5]
        : neutral && lit
          ? c.text
          : label,
    focus: state.focused ? c.primary : "transparent",
    glow: inactive
      ? 0
      : state.focused || state.selected || state.hovered
        ? 6
        : variant === "primary"
          ? uiTheme.glow.soft
          : 0,
    interactive: !inactive,
    accent,
    /** The painted edge, and how much of it to show. */
    rim: state.selected && neutral ? c.primary : rim,
    rimAlpha: state.disabled ? 0.42 : state.pending ? 0.6 : 1,
    /** Light spreading inward from the rim, 0 to 1. */
    inner: inactive
      ? 0
      : state.pressed
        ? 0.35
        : state.selected
          ? 1
          : variant === "primary"
            ? 0.8
            : state.hovered
              ? 0.6
              : neutral
                ? 0
                : 0.4,
    /** Corner brackets mark a selection without relying on colour. */
    bracketed: !!state.selected,
  };
}

const CUT = `${uiTheme.frame.panelCut}px`;

export const uiThemeCss = {
  ...Object.fromEntries(
    Object.entries(uiTheme.colors).map(([key, value]) => [
      `--ui-${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
      value,
    ]),
  ),
  "--ui-font-body": uiTheme.fonts.body,
  "--ui-font-title": uiTheme.fonts.title,
  "--ui-corner-cut": `${uiTheme.frame.panelCut}px`,
  "--ui-panel-clip": `polygon(${CUT} 0, calc(100% - ${CUT}) 0, 100% ${CUT}, 100% calc(100% - ${CUT}), calc(100% - ${CUT}) 100%, ${CUT} 100%, 0 calc(100% - ${CUT}), 0 ${CUT})`,
  "--ui-scale": "1",
} as Record<string, string>;

export function uiThemeCssText() {
  return `:root {\n${Object.entries(uiThemeCss)
    .map(([key, value]) => `  ${key}: ${value};`)
    .join("\n")}\n}\n`;
}

/** User scale is independent of device pixel ratio and clamped at its public limits. */
export function logicalUiScale(value: number) {
  return Number.isFinite(value) ? Math.min(1.5, Math.max(0.75, value)) : 1;
}
