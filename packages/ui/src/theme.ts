/** The same for every kind of control. */
const everyPart = <T>(it: T): Record<ControlPart, T> => ({
  ...{ main: it, action: it, row: it, tab: it },
  ...{ field: it, close: it, arrow: it },
});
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
    corner: "cut" as CornerForm,
    bar: "solid" as BarForm,
    mark: "brackets" as MarkForm,
  },
  /** How each kind of control is built, and the form of its corners (`frame`: as
   * everything else). A theme changes them; a single control may as well. */
  build: everyPart("outline" as ControlBuild),
  shape: everyPart("frame" as ControlShape),
  panel: {
    form: "frame" as PanelForm,
    /** The title of a window on a plate of its own: its colour, its letters and the line
     * under it. Empty: the title stands on the window. */
    ...{ head: "", headInk: "", headLine: "" },
    /** The ground of a window without a frame. Empty: that of any other panel. */
    window: "",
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
  /** Whatever stands straight on the picture, without a panel: the soft dark under its
   * words, and a thin dark line around letters and signs, so that they are read over a
   * white floor. */
  open: {
    ground: "#000208",
    strength: 0.72,
    halo: "#00040e",
    haloStrength: 0.85,
    haloWidth: 3,
  },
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

/** The form of a corner. Some differ from corner to corner, so that the outline
 * alone tells whose screen it is. */
export type CornerForm =
  "cut" | "round" | "scoop" | "step" | "patch" | "leaf" | "fold" | "slant";
/** `tail`: one leaning end on the right, as the plate of a title. `pill`: half round
 * ends. */
export type ControlShape = CornerForm | "frame" | "tail" | "pill" | "square";
/** What a control is made of.
 * - `outline`: a dark box with a lit edge, the look of the game.
 * - `fill`: a solid block without an edge.
 * - `plate`: a light solid plate with dark letters.
 * - `flat`: nothing but its letters and a dividing line; a ground when used.
 * - `typed`: letters between brackets, a full block when used. */
export type ControlBuild = "outline" | "fill" | "plate" | "flat" | "typed";
/** What a control is for. Without one: `main` for the primary variant, else
 * `action`. */
export type ControlPart =
  "main" | "action" | "row" | "tab" | "field" | "close" | "arrow";
/** A panel with a frame, a ground alone, four corner ticks, a line on top, or
 * nothing but the room it takes. */
export type PanelForm = "frame" | "fill" | "ticks" | "line" | "open";
/** How a measured value is filled. */
export type BarForm =
  | "solid"
  | "blocks"
  | "slant"
  | "round"
  | "thin"
  | "ticks"
  | "hatch"
  /** A track without an edge. */
  | "plain";
/** What marks the chosen one in a list, beside its colour. */
export type MarkForm =
  "brackets" | "edge" | "arrow" | "line" | "gem" | "double";

type Points = readonly (readonly [x: number, y: number])[];
/** The corners of a box, each from its first to its last point, clockwise: top
 * left, top right, bottom right, bottom left. */
export function cornerPoints(
  w: number,
  h: number,
  k: number,
  form: CornerForm = uiTheme.frame.corner,
): readonly [Points, Points, Points, Points] {
  const corner = (
    at: number,
    from: readonly [number, number],
    to: readonly [number, number],
    inner: readonly [number, number],
  ): Points => {
    const outer = [
      from[0] + to[0] - inner[0],
      from[1] + to[1] - inner[1],
    ] as const;
    const arc = (around: readonly [number, number]): Points =>
      Array.from({ length: 7 }, (_, i) => {
        const a = (i / 6) * (Math.PI / 2),
          [c, s] = [Math.cos(a), Math.sin(a)];
        return [
          around[0] + (from[0] - around[0]) * c + (to[0] - around[0]) * s,
          around[1] + (from[1] - around[1]) * c + (to[1] - around[1]) * s,
        ] as const;
      });
    const even = at % 2 === 0;
    switch (form) {
      case "cut":
        return [from, to];
      case "round":
        return arc(inner);
      case "scoop":
        return arc(outer);
      case "step":
        return [from, inner, to];
      case "patch":
        return even ? [from, inner, to] : [outer];
      case "leaf":
        return even ? arc(inner) : [outer];
      case "fold":
        return even ? [outer] : [from, to];
      case "slant":
        return [even ? to : outer];
    }
  };
  return [
    corner(0, [0, k], [k, 0], [k, k]),
    corner(1, [w - k, 0], [w, k], [w - k, k]),
    corner(2, [w, h - k], [w - k, h], [w - k, h - k]),
    corner(3, [k, h], [0, h - k], [k, h - k]),
  ];
}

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
  const [topLeft, topRight, bottomRight, bottomLeft] = cornerPoints(w, h, cut);
  // The sides of a slanted plate lean, and its accents with them.
  const lean = uiTheme.frame.corner === "slant" && h ? cut / h : 0;
  const across = Math.min(40, w / 3);
  const down = Math.min(30, h / 3);
  return {
    outline: [...topLeft, ...topRight, ...bottomRight, ...bottomLeft],
    accents: [
      [[lean * (h - down), down], ...topLeft, [across, 0]],
      [[w - lean * (h - down), h - down], ...bottomRight, [w - across, h]],
      [[w - across, 0], ...topRight, [w - lean * down, down]],
      [[across, h], ...bottomLeft, [lean * down, h - down]],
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
  part?: ControlPart;
  /** In place of what the theme says for the part. */
  build?: ControlBuild;
  shape?: ControlShape;
  /** What lies behind it where that is not a panel. */
  over?: string;
};

/** Rest, hover, pressed and selected fills, the rim, and the label colour. */
export type ControlPaint = readonly [
  rest: string,
  hover: string,
  press: string,
  selected: string,
  rim: string,
  label: string,
];
export const controlPaint: Record<ControlVariant, ControlPaint> = {
  primary: ["#04306a", "#07478f", "#021d45", "#064590", "#2fe6ff", "#5cedff"],
  secondary: ["#02183f", "#06306a", "#010f2b", "#042c62", "#1c81c6", "#f4faff"],
  ghost: ["#010f2d", "#052a5c", "#010b22", "#042c62", "#175285", "#b9daf5"],
  danger: ["#430a24", "#6a1033", "#2a0617", "#6d1236", "#ff5b78", "#ffe3e8"],
  warning: ["#3a2710", "#5c3f17", "#251808", "#614317", "#ffd26d", "#fff1cf"],
  success: ["#053a36", "#0a5a4e", "#03251f", "#0b5e50", "#48eba6", "#dcfff0"],
};

/** The paint of a control that is not an outline. A ground of "" is none. */
export interface PartPaint {
  readonly rest: string;
  readonly hover: string;
  readonly press: string;
  readonly chosen: string;
  readonly ink: string;
  readonly chosenInk: string;
  /** What marks the chosen one, a brace or a spinner. */
  readonly edge: string;
  /** Along the foot of the control. */
  readonly line: string;
}
/** What a theme paints a part with in place of the colours of its variant. Red,
 * amber and green controls keep theirs. */
export const partPaint = everyPart(undefined as Partial<PartPaint> | undefined);

/** The colours of whatever is not an outline. `theme-builds.ts` puts them here when the
 * first theme that has some is loaded: the sign-in page does without. */
export const later: {
  built?: (
    state: ControlState,
    lined: OutlineStyle,
    form: { build: ControlBuild; shape: ControlShape; part: ControlPart },
  ) => ControlStyle;
} = {};
export interface ControlStyle extends Omit<OutlineStyle, "border"> {
  readonly border: string;
  readonly build: ControlBuild;
  readonly shape: ControlShape;
  readonly part: ControlPart;
  /** Along its foot. Empty: none. */
  readonly line: string;
  /** What marks the chosen one. */
  readonly mark: string;
  /** Cut strokes at its edge: danger, for whoever does not see red. */
  readonly alarm: boolean;
  /** The colour behind the letters. */
  readonly ground: string;
  /** Quieter letters on it. */
  readonly soft: string;
  /** Around it for whoever has no pointer. */
  readonly ring: string;
}
/** The one place that decides how a control looks. States compose: the variant's
 * hue survives selection, focus and pending. */
export function resolveControlStyle(state: ControlState = {}): ControlStyle {
  const c = uiTheme.colors,
    variant = state.variant ?? "primary",
    part = state.part ?? (variant === "primary" ? "main" : "action"),
    build = state.build ?? uiTheme.build[part],
    shape = state.shape ?? uiTheme.shape[part],
    lined = outlineStyle(state);
  if (build === "outline" || !later.built)
    return {
      ...lined,
      ...{ build: "outline" as ControlBuild, shape, part },
      ...{ line: "", mark: lined.rim, alarm: false },
      ...{ ground: lined.fill, soft: c.textSecondary, ring: c.text },
    };
  return later.built(state, lined, { build, shape, part });
}
export type OutlineStyle = ReturnType<typeof outlineStyle>;
function outlineStyle(state: ControlState) {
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

type Loose<T> = {
  -readonly [K in keyof T]?: T[K] extends number
    ? number
    : T[K] extends
          | CornerForm
          | BarForm
          | MarkForm
          | ControlBuild
          | ControlShape
          | PanelForm
      ? T[K]
      : string;
};
/** What a theme changes. Everything it leaves out stays as in `uiTheme`. */
export interface UiSkin {
  readonly colors?: Loose<typeof uiTheme.colors>;
  readonly surface?: Loose<typeof uiTheme.surface>;
  readonly frame?: Loose<typeof uiTheme.frame>;
  readonly glow?: Loose<typeof uiTheme.glow>;
  readonly open?: Loose<typeof uiTheme.open>;
  readonly tracking?: Loose<typeof uiTheme.tracking>;
  readonly controls?: Partial<Record<ControlVariant, ControlPaint>>;
  /** How its controls are built, their form, and what they are painted with. */
  readonly build?: Loose<typeof uiTheme.build>;
  readonly shape?: Loose<typeof uiTheme.shape>;
  readonly parts?: Partial<Record<ControlPart, Partial<PartPaint>>>;
  readonly panel?: Loose<typeof uiTheme.panel>;
  /** For a skin with dark letters: what is worn on a ground that is always dark, such as
   * that of a map. */
  readonly dark?: UiSkin;
  /** Another typeface for a role, and its size beside the usual one. */
  readonly faces?: Partial<
    Record<
      UiFace,
      {
        readonly face: UiFace;
        readonly scale?: number;
        /** Thicker letters, for a screen read across a room. */
        readonly weight?: number;
      }
    >
  >;
}
export type UiFace = "label" | "body" | "title" | "number";
const groups = {
  colors: uiTheme.colors,
  surface: uiTheme.surface,
  frame: uiTheme.frame,
  glow: uiTheme.glow,
  open: uiTheme.open,
  tracking: uiTheme.tracking,
  controls: controlPaint,
  build: uiTheme.build,
  shape: uiTheme.shape,
  parts: partPaint,
  panel: uiTheme.panel,
};
let worn: UiSkin | undefined;
/** The skin that is painted with now. Undefined: the look of the game itself. */
export const wornSkin = () => worn;
/** Paints with another skin. The tokens change in place, only for as long as
 * `paint` runs, so every part of the kit follows without knowing about themes. */
export function withSkin<T>(skin: UiSkin | undefined, paint: () => T): T {
  if (skin === worn) return paint();
  const before = worn;
  wear(skin);
  try {
    return paint();
  } finally {
    wear(before);
  }
}
const plain = new Map<object, object>(
  Object.values(groups).map((group) => [group, { ...group }]),
);
function wear(skin: UiSkin | undefined) {
  for (const [name, group] of Object.entries(groups))
    Object.assign(group, plain.get(group), skin?.[name as keyof typeof groups]);
  worn = skin;
}
/** A table of theme colours made once for a module. Its entries follow the skin. */
export function themed<T extends object>(build: () => T): T {
  const made = new WeakMap<object, T>();
  const first = build();
  const now = () => {
    if (!worn) return first;
    let table = made.get(worn);
    if (!table) made.set(worn, (table = build()));
    return table;
  };
  const live = (Array.isArray(first) ? [] : {}) as T;
  for (const key of Object.keys(first) as (keyof T)[])
    Object.defineProperty(live, key, {
      enumerable: true,
      get: () => now()[key],
    });
  return live;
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
