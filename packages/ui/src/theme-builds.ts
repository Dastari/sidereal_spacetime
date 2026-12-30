/** The colours of controls that are not outlines, and how letters stay readable on
 * them. Loaded with the first theme that builds its controls another way. */
import {
  type ControlBuild,
  controlPaint,
  type ControlPart,
  type ControlVariant,
  later,
  type PartPaint,
  partPaint,
  uiTheme,
} from "./theme";

const channels = (hex: string) => {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [n >> 16, (n >> 8) & 255, n & 255] as const;
};
/** `t` of the way from `a` to `b`. */
export const mix = (a: string, b: string, t: number) => {
  const [x, y] = [channels(a), channels(b)];
  return `#${x
    .map((v, i) =>
      Math.round(v + (y[i]! - v) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};
const light = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
/** How far two colours are apart for whoever reads one on the other, 1 to 21. */
export const contrast = (a: string, b: string) => {
  const [x, y] = [light(a), light(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const legible = new Map<string, string>();
/** The first of these colours that can be read on `ground` as it is, else the
 * first one made so. */
export const firstReadable = (
  colors: readonly string[],
  ground: string,
  least = 4.5,
) =>
  colors.find((color) => contrast(color, ground) >= least) ??
  readable(colors[0]!, ground, least);
/** The same colour, as much darker or lighter as it takes to be read on `ground`:
 * 4.5 for letters, 3 for large ones and for marks. */
export function readable(color: string, ground: string, least = 4.5) {
  const key = color + ground + least,
    known = legible.get(key);
  if (known) return known;
  const to = contrast("#ffffff", ground) > contrast("#000000", ground);
  let made = color;
  for (let t = 0.1; contrast(made, ground) < least && t < 1.05; t += 0.1)
    made = mix(color, to ? "#ffffff" : "#000000", Math.min(1, t));
  if (legible.size > 2000) legible.clear();
  legible.set(key, made);
  return made;
}

/** The colours of a build for a theme that names none of its own. */
function builtPaint(
  build: ControlBuild,
  variant: ControlVariant,
  part: ControlPart,
): PartPaint {
  const { colors: c, surface } = uiTheme,
    [rest, hover, press, selected, rim, label] = controlPaint[variant],
    quiet = variant === "secondary" || variant === "ghost",
    own = quiet || variant === "primary" ? partPaint[part] : undefined,
    of = (paint: PartPaint) => (own ? { ...paint, ...own } : paint);
  // Something is wrong with what this row names: a full red in every theme, never a mix
  // with its ground.
  if (part === "row" && variant === "danger" && build !== "typed")
    return {
      ...{ rest: "#7d1230", hover: "#9c1a3d", press: "#560c22" },
      ...{ chosen: "#b8173c", ink: "#ffffff", chosenInk: "#ffffff" },
      ...{ edge: "#ffffff", line: "" },
    };
  switch (build) {
    case "plate": {
      const plate = quiet ? mix(c.text, c.border, 0.16) : rim;
      return of({
        ...{ rest: plate, hover: mix(plate, "#ffffff", 0.4) },
        ...{ press: mix(plate, "#000000", 0.18), chosen: c.primary },
        ...{ ink: surface.inset, chosenInk: surface.inset },
        ...{ edge: quiet ? c.primary : surface.inset, line: "" },
      });
    }
    case "flat":
      return of({
        ...{ rest: "", hover: mix(surface.panel, rim, 0.22) },
        press: mix(surface.panel, rim, 0.1),
        chosen: mix(surface.panel, quiet ? c.primary : rim, 0.26),
        ...{ ink: label, chosenInk: c.text },
        ...{ edge: quiet ? c.primary : rim },
        line: mix(surface.panel, c.border, 0.55),
      });
    case "typed":
      return of({
        ...{ rest: "", hover: mix(surface.panel, rim, 0.3) },
        ...{ press: mix(surface.panel, rim, 0.12), chosen: rim },
        ink: label,
        chosenInk: firstReadable([surface.inset, c.text], rim),
        ...{ edge: rim, line: "" },
      });
    default:
      return of({
        rest: mix(rest, rim, quiet ? 0.24 : 0.12),
        hover: mix(hover, rim, 0.3),
        ...{ press, chosen: mix(selected, rim, 0.2) },
        ...{ ink: label, chosenInk: c.text },
        ...{ edge: quiet ? c.primary : rim, line: "" },
      });
  }
}

/** Under the pointer: brighter behind dark letters, deeper behind light ones. */
const lifted = (ground: string, ink: string) =>
  contrast(ink, "#ffffff") > contrast(ink, "#000000")
    ? mix(ground, "#ffffff", 0.6)
    : mix(ground, "#000000", 0.2);
/** The ground of a control that cannot be used, never that of the page itself. */
const asleep = () => {
  const { inset, panel } = uiTheme.surface;
  return contrast(inset, panel) < 1.05
    ? mix(panel, uiTheme.colors.text, 0.12)
    : inset;
};
const builtStyle: NonNullable<typeof later.built> = (
  state,
  lined,
  { build, shape, part },
) => {
  const c = uiTheme.colors,
    variant = state.variant ?? "primary",
    paint = builtPaint(build, variant, part),
    { interactive } = lined,
    used = interactive && (state.hovered || state.pressed),
    fill = state.disabled
      ? paint.rest && asleep()
      : state.pressed && interactive
        ? paint.press
        : state.selected
          ? !used
            ? paint.chosen
            : paint.chosen
              ? lifted(paint.chosen, paint.chosenInk)
              : paint.hover
          : used
            ? paint.hover
            : paint.rest,
    ground = fill || state.over || uiTheme.surface.panel,
    ink = state.selected && !state.pressed ? paint.chosenInk : paint.ink,
    edge = readable(paint.edge, ground, 3);
  return {
    ...lined,
    ...{ build, shape, part, fill, ground },
    text: state.disabled
      ? readable(c.textMuted, ground, 3)
      : part === "close" || part === "arrow"
        ? // A sign alone is large.
          firstReadable([ink, uiTheme.surface.inset], ground, 3)
        : readable(ink, ground),
    // Quieter letters are those of the page where it can be read, else its own in part.
    soft:
      contrast(c.textSecondary, ground) >= 4.5
        ? c.textSecondary
        : readable(mix(readable(ink, ground), ground, 0.22), ground),
    ...{ glow: 0, inner: 0 },
    ...{ rim: edge, border: edge, mark: edge },
    line: state.disabled ? "" : paint.line,
    ring: firstReadable([c.primary, paint.ink], ground, 3),
    alarm: variant === "danger" && !state.disabled,
  };
};

/** From here on `resolveControlStyle` knows every build. */
export const loadBuildColors = () => {
  later.built = builtStyle;
};
