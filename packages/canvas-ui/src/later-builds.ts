/** Where `control-builds.ts` puts its painters. The toolkit draws its own boxes without
 * them, so the sign-in page need not load what only a theme uses. Whoever wears a skin
 * with other builds, or gives one control a build of its own, calls `loadBuilds()`. */
import type { ControlShape, ControlStyle, PanelForm } from "@sidereal/ui/theme";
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
} = {};

/** How far the end of a tail leans: as steep as a title plate, never a triangle. */
export const leanOf = ({ w, h }: Rect) => Math.min(h * 0.55, w * 0.3);
/** What the form of a control leaves for its words: they never reach its slope. */
export const shapeRoom = (r: Rect, shape: ControlShape): Rect =>
  shape === "tail" ? { ...r, w: r.w - leanOf(r) * 0.72 } : r;
