/**
 * How much a screen in the world can say. The player's monitor decides, not the
 * canvas behind the glass: from the room a large wall screen covers about 160 x 73
 * real pixels of a monitor with 1080 lines, and a desk screen 41 x 20. So a page
 * has two states, one that is read from the room and one for whoever uses it.
 */
export type ScreenUse = "room" | "use";
export interface GlassSize {
  readonly widthM: number;
  readonly heightM: number;
}

/** The camera of a station at its usual zoom: so many metres of the world lie one
 * above the other in the picture, and it looks down by so much. */
const VIEW_M = 16.2,
  LOOKS_DOWN = (35.26 * Math.PI) / 180;
/** No letter covers fewer real pixels than this. */
export const LEAST_LETTER_PX = 14;
/** The monitor that the page for the room is made for. */
export const ROOM_LINES = 1080;
/** A glass this much wider than high, as on the hatch of a machine, is a strip across
 * the view. The camera goes closer to it, and its page has fewer and larger lines. */
const FLAT = { from: 2.5, fills: 0.94, height: 224 };
const isFlat = ({ widthM, heightM }: GlassSize) =>
  widthM / heightM >= FLAT.from;
/** Of the view that a screen in use fills. */
export const useFills = (size: GlassSize) => (isFlat(size) ? FLAT.fills : 0.86);
/** Where the camera stands for a screen in use: the metres of the world that lie one
 * above the other in the picture, and how far the middle of the picture is below the
 * middle of the glass. `foot` of the view, 0..1, stays free below the glass. */
export function useView(size: GlassSize, aspect: number, foot = 0) {
  const fills = useFills(size),
    // The glass moves up before it becomes smaller.
    room = 1 - foot - Math.min(foot, HEAD),
    highM = Math.max(
      size.heightM / Math.min(fills, room),
      size.widthM / (fills * aspect),
    ),
    spare = (1 - size.heightM / highM) / 2;
  return { highM, downM: Math.max(0, foot - spare) * highM };
}
/** Of the view, above a glass that moved up. */
const HEAD = 0.02;
/** Real pixels for one metre on a wall, seen from the room, on a monitor with this
 * many lines. Heights are shorter by the way the camera looks down. */
export const roomPixelsPerM = (lines = ROOM_LINES) => ({
  across: lines / VIEW_M,
  up: (lines / VIEW_M) * Math.cos(LOOKS_DOWN),
});
/** Real pixels of a glass on such a monitor. */
export function glassPixels(
  { widthM, heightM }: GlassSize,
  use: ScreenUse,
  monitor: { width: number; height: number },
) {
  if (use === "room") {
    const { across, up } = roomPixelsPerM(monitor.height);
    return { width: widthM * across, height: heightM * up };
  }
  const k =
    Math.min(monitor.width / widthM, monitor.height / heightM) *
    useFills({ widthM, heightM });
  return { width: widthM * k, height: heightM * k };
}

export interface ScreenFit {
  readonly use: ScreenUse;
  /** The page, in units of the interface. */
  readonly width: number;
  readonly height: number;
  /** No letter is smaller, in the same units. Infinity: there is no room for one. */
  readonly least: number;
  /** Pixels of the canvas for one unit. */
  readonly scale: number;
}
/** In use a page is so high, or so wide on an upright glass: letters of 16 are then
 * an eighteenth of the height. */
const USE_HEIGHT = 288,
  USE_WIDTH = 240,
  /** A tall glass has rows enough, so its letters are larger instead. One as narrow
   * as a device in the hand needs the width for its words. */
  TALL = { from: 0.5, to: 0.75, width: 224 },
  USE_LEAST = 16;
const useWidth = ({ widthM, heightM }: GlassSize) => {
  const shape = widthM / heightM;
  // A nearly square glass still needs room for a row of controls and a way back.
  if (shape >= TALL.to) return USE_HEIGHT;
  return shape > TALL.from && shape < TALL.to ? TALL.width : USE_WIDTH;
};
/** Canvas pixels: enough for the closest zoom from the room, and for a glass that
 * fills a monitor with 720 lines. */
const ROOM_CANVAS_PER_M = 213,
  MOST = { room: [768, 384], use: [1280, 720] } as const;

/** Pages for a screen that is used from where the player stands: less on each of them,
 * so that the letters keep their real pixels. In steps, so that a page does not move
 * with every turn of the wheel. */
const NEAR_HEIGHTS = [288, 240, 208];
const unitsFor = (highPx: number) => (highPx * USE_LEAST) / LEAST_LETTER_PX;
const nearHeight = (highPx: number) =>
  NEAR_HEIGHTS.find((h) => h <= unitsFor(highPx)) ?? NEAR_HEIGHTS.at(-1)!;
/** Whether a glass this high in the picture can be used from there. */
export function usableFromHere(
  { widthM, heightM }: GlassSize,
  highPx: number,
  /** It is already: then a little less is still enough. */
  now = false,
) {
  const units = unitsFor(highPx) * (now ? 1.08 : 1);
  return heightM > widthM
    ? units * (widthM / heightM) >= useWidth({ widthM, heightM })
    : units >= (widthM / heightM < 1.5 ? USE_HEIGHT : NEAR_HEIGHTS.at(-1)!);
}

/** Size of a page and of its canvas for a glass in one of its two states. */
export function fitScreen(
  size: GlassSize,
  use: ScreenUse,
  /** Used from where the player stands: so many real pixels is the glass high. */
  highPx?: number,
): ScreenFit {
  const { widthM, heightM } = size;
  if (use === "room") {
    const { across, up } = roomPixelsPerM(),
      height = heightM * across,
      // Bucket the projected height so a camera move need not redraw every frame.
      least =
        highPx === undefined
          ? (LEAST_LETTER_PX * across) / up
          : Math.max(
              12,
              (LEAST_LETTER_PX * height) / (Math.floor(highPx / 8) * 8),
            );
    return {
      ...{ use, width: widthM * across, height },
      // One line of letters needs a little air above and below.
      least: height >= least * 1.6 ? Math.ceil(least) : Infinity,
      scale: canvasPixels(size, use).width / (widthM * across),
    };
  }
  const k =
      heightM > widthM
        ? useWidth(size) / widthM
        : Math.min(
            isFlat(size) ? FLAT.height : USE_HEIGHT,
            highPx === undefined ? Infinity : nearHeight(highPx),
          ) / heightM,
    width = widthM * k;
  return {
    ...{ use, width, height: heightM * k, least: USE_LEAST },
    scale: canvasPixels(size, use).width / width,
  };
}
/** The canvas has the shape of its glass, whatever that is: its pixels are square
 * there. Of the whole numbers near the size that is wanted, those that fit best. */
export function canvasPixels({ widthM, heightM }: GlassSize, use: ScreenUse) {
  const [w, h] = MOST[use],
    perM = Math.min(
      w / widthM,
      h / heightM,
      use === "room" ? ROOM_CANVAS_PER_M : Infinity,
    ),
    // Counted along the shorter side, where a pixel is worth most.
    [short, long] = [Math.min(widthM, heightM), Math.max(widthM, heightM)],
    most = Math.max(2, Math.floor(short * perM + 0.01));
  let best = { short: 0, long: 0, off: Infinity };
  for (let n = most; n > Math.max(0, most - 8); n--) {
    const across = Math.round((n * long) / short),
      off = Math.abs((across * short) / (n * long) - 1);
    if (off < best.off - 0.0005) best = { short: n, long: across, off };
  }
  return heightM > widthM
    ? { width: best.short, height: best.long }
    : { width: best.long, height: best.short };
}
