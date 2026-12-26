/** Where the parts of the station map stand in a window of any shape. The map keeps its one scale and gets
 * the place where the station is largest; what it leaves free goes to the list and the legend. */
import { clamp } from "./kit/data/interaction";
import { fitShape } from "./kit/data/map-view";
import type { Rect } from "./layout";

/** Kept free around the station, in pixels. Berth numbers stand outside the hull; the longest is "REFIT".
 * `side`: more on the right, for the buttons of the zoom. */
export const MAP_MARGIN = { x: 50, y: 30, side: 34 } as const;
export const MAP_BAR = 48;

const GAP = 12,
  /** The list beside the map, and with a second column for the chosen place and the legend. */
  SIDE = { least: 290, most: 400, share: 0.34, two: 620, widest: 780 },
  /** The map never gets smaller than this share of the window to make room for words. */
  MAP_SHARE = 0.5,
  LEGEND = { least: 96, most: 152 },
  /** "Where do you want to go?" with its two lines. */
  QUESTION = 96;

export interface StationMapLayout {
  readonly map: Rect;
  readonly list: Rect;
  readonly detail: Rect;
  readonly legend?: Rect;
  /** The map is turned a quarter. */
  readonly turned: boolean;
}

export function stationMapLayout(
  r: Rect,
  /** The station in metres. */
  station: { readonly w: number; readonly h: number },
  /** A place is chosen: on a phone its words need more room than the question alone. */
  chosen: boolean,
): StationMapLayout {
  const padX = 2 * MAP_MARGIN.x + MAP_MARGIN.side,
    padY = 2 * MAP_MARGIN.y,
    fit = (w: number, h: number) =>
      fitShape(station, { w: w - padX, h: h - padY });
  const least = clamp(r.w * SIDE.share, SIDE.least, SIDE.most),
    under = Math.max(240, r.h * 0.4),
    beside = {
      w: r.w - least - GAP,
      h: r.h - MAP_BAR,
      ...fit(r.w - least - GAP, r.h - MAP_BAR),
    },
    above = {
      w: r.w,
      h: Math.max(170, r.h - MAP_BAR - GAP - under),
      ...fit(r.w, Math.max(170, r.h - MAP_BAR - GAP - under)),
    };
  const high = clamp(r.h * 0.3, 164, 224),
    top = r.y + MAP_BAR;
  if (r.w >= 640 && beside.scale * 1.1 >= above.scale) {
    const { turned, scale } = beside,
      used = (turned ? station.h : station.w) * scale + padX,
      most = Math.max(least, Math.min(SIDE.widest, r.w * (1 - MAP_SHARE))),
      side = clamp(r.w - GAP - used, least, most),
      x = r.x + r.w - side,
      map = { x: r.x, y: top, w: r.w - side - GAP, h: beside.h };
    if (side < SIDE.two) {
      // In a low window the question alone leaves the room to the list.
      const words = chosen || r.h > 420 ? high : QUESTION;
      return {
        map,
        turned,
        list: { x, y: r.y, w: side, h: r.h - words - 10 },
        detail: { x, y: r.y + r.h - words, w: side, h: words },
      };
    }
    return {
      map,
      turned,
      ...twoColumns({ x, y: r.y, w: side, h: r.h }, high),
    };
  }
  const { turned, scale } = above,
    used = (turned ? station.w : station.h) * scale + padY,
    h = clamp(used, 170, above.h),
    map = { x: r.x, y: top, w: r.w, h },
    y = top + h + 10,
    rest = { x: r.x, y, w: r.w, h: r.y + r.h - y };
  if (r.w >= SIDE.two) return { map, turned, ...twoColumns(rest, high) };
  // On a phone the question alone takes little, so the list has the room.
  const words = chosen ? 172 : QUESTION;
  return {
    map,
    turned,
    list: { ...rest, h: rest.h - words - 10 },
    detail: { ...rest, y: r.y + r.h - words, h: words },
  };
}
/** The list, and beside it the chosen place with the legend under it. */
function twoColumns(r: Rect, high: number) {
  const w = (r.w - GAP) / 2,
    x = r.x + w + GAP,
    legend = r.h - high - 10 >= LEGEND.least,
    h = legend ? high : r.h;
  return {
    list: { ...r, w },
    detail: { x, y: r.y, w, h },
    ...(legend && {
      legend: {
        x,
        y: r.y + high + 10,
        w,
        h: Math.min(LEGEND.most, r.h - high - 10),
      },
    }),
  };
}
