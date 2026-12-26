/** How a page fits a screen in the world: what counts is the size of the glass
 * and the distance from which people read it, never the browser window. */
import type { WorldScreen } from "@sidereal/content/world-screens";
import { screenPixels } from "@sidereal/content/world-screens";

/** One interface pixel seen from one metre, so that letters look as large on a
 * wall as on a desk: the reference pixel of the web, 1/96 inch at 28 inches. */
const PIXEL_PER_M = 0.000372;
/** Nothing is drawn smaller than this in the world, metres for one interface
 * pixel: a button of 44 is then as wide as a finger. */
const LEAST_PIXEL_M = 0.0002;
/** Whoever uses a screen has it as large as their own view, not larger. */
const MOST = { w: 1920, h: 760 };

export interface ScreenFit {
  /** Pixels of the glass for one interface pixel. */
  readonly scale: number;
  /** The page in interface pixels. */
  readonly w: number;
  readonly h: number;
  /** One thing after another, two side by side, or three. */
  readonly columns: 1 | 2 | 3;
  /** Where the parts of a page are chosen: a list to begin with and a way back,
   * tabs above the page, or a list that stays at the side. */
  readonly nav: "steps" | "tabs" | "list";
  /** So flat that each row counts. */
  readonly low: boolean;
  /** Read from across the room: few words, large. */
  readonly far: boolean;
}

export type ScreenSize = Pick<
  WorldScreen,
  "widthM" | "heightM" | "pixelsWide" | "readM"
>;

/** The room of a page of this many interface pixels. */
export function layoutFor(
  w: number,
  h: number,
): Pick<ScreenFit, "columns" | "nav" | "low"> {
  const columns = w < 560 ? 1 : w < 1180 ? 2 : 3;
  return {
    columns,
    nav: columns === 1 ? "steps" : columns === 3 ? "list" : "tabs",
    low: h < 480,
  };
}

export function fitScreen(s: ScreenSize): ScreenFit {
  const { width, height } = screenPixels(s);
  const pixelM = Math.max(
    LEAST_PIXEL_M,
    s.readM * PIXEL_PER_M,
    s.widthM / MOST.w,
    s.heightM / MOST.h,
  );
  const scale = (width * pixelM) / s.widthM;
  const w = width / scale,
    h = height / scale;
  return { scale, w, h, ...layoutFor(w, h), far: s.readM >= 3 };
}
