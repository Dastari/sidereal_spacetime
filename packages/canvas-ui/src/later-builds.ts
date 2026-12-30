/** Where `control-builds.ts` puts its painters. The toolkit draws its own boxes without
 * them, so the sign-in page need not load what only a theme uses. Whoever wears a skin
 * with other builds, or gives one control a build of its own, calls `loadBuilds()`. */
import {
  type ControlShape,
  type ControlStyle,
  type PanelForm,
  type UiSkin,
  uiTheme,
  withSkin,
  wornSkin,
} from "@sidereal/ui/theme";
import type { Rect } from "./layout";

type Pen = CanvasRenderingContext2D;
export const builds: {
  control?: (
    c: Pen,
    r: Rect,
    style: ControlStyle,
    state: {
      readonly selected?: boolean;
      /** Chosen with the keys or a controller, not with a pointer. */
      readonly ring?: boolean;
      /** What stands on it is written in the usual colour of letters. */
      readonly plain?: boolean;
    },
  ) => void;
  /** `ground`: it lies over something else, so it always has one. */
  panel?: (
    c: Pen,
    r: Rect,
    form: Exclude<PanelForm, "frame">,
    paint: {
      readonly ground: string | undefined;
      readonly line: string;
      /** The outline of a panel in this theme. */
      readonly path: () => void;
    },
  ) => void;
  field?: (
    c: Pen,
    r: Rect,
    state: {
      readonly hovered?: boolean;
      readonly focused?: boolean;
      readonly disabled?: boolean;
      readonly readOnly?: boolean;
    },
    tone: string | undefined,
  ) => void;
  /** The ground of a chosen row, if the usual letters are read on it. */
  chosen?: () => string | undefined;
  /** The colours of the states, as they are read on this ground. */
  tones?: (fill: string) => UiSkin["colors"];
} = {};

/** False in a look without borders: what a thing is made of says where it ends. */
export const framed = () => uiTheme.panel.form === "frame";

const turned = new WeakMap<UiSkin, Map<string, UiSkin>>();
/** What stands on a filled control, in the letters that are read on it: in a chosen row
 * the colours turn round. */
export function onControl(style: ControlStyle, paint: () => void) {
  const skin = wornSkin();
  if (!skin || !style.fill || style.build === "outline") return paint();
  let known = turned.get(skin);
  if (!known) turned.set(skin, (known = new Map()));
  const key = `${style.fill}${style.text}${style.soft}`;
  let made = known.get(key);
  if (!made) {
    const { text, soft, fill } = style;
    made = {
      ...skin,
      colors: {
        ...skin.colors,
        ...{ text, textSecondary: soft, textMuted: soft, primary: text },
        ...{ input: fill, border: soft, ...builds.tones?.(fill) },
      },
    };
    known.set(key, made);
  }
  return withSkin(made, paint);
}

/** Paints what always has a dark ground, such as a map. `to` gives the colour that a
 * caller took from the skin as it is there. */
export function onDark<T>(paint: (to?: (color: string) => string) => T): T {
  const skin = wornSkin(),
    dark = skin?.dark;
  if (!dark) return paint();
  const names = Object.keys(
      dark.colors ?? {},
    ) as (keyof typeof uiTheme.colors)[],
    to = (color: string) =>
      dark.colors![names.find((name) => skin.colors?.[name] === color)!] ??
      color;
  return withSkin(dark, () => paint(to));
}

/** How far the end of a tail leans: as steep as a title plate, never a triangle. */
/** On a glass a tall tile leans as its title does. In a window it has small words down to its
 * lower edge, so it leans no more than a key. */
export const leanOf = ({ w, h }: Rect) =>
  Math.min(h * 0.55, w * 0.3, uiTheme.panel.window ? 20 : Infinity);
/** What the form of a control leaves for its words: they never reach its slope. */
export const shapeRoom = (r: Rect, shape: ControlShape): Rect =>
  shape === "tail" ? { ...r, w: r.w - leanOf(r) * 0.72 } : r;
