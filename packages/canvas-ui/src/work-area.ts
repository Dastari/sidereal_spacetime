import type { Rect } from "./layout";
import {
  createPlacementStore,
  type PlacementStore,
} from "./kit/overlays/window-geometry";
import { showsBeside } from "./you";

/** Where windows stand on a wide screen: beside the person in the middle, clear of what the player
 * needs while one is open. */
export interface WorkArea {
  readonly width: number;
  readonly height: number;
  /** What stays in sight, the least needed first: where all of it leaves no room, that gives way. */
  readonly taken: readonly Rect[];
  /** The windows placed so far in this paint. */
  readonly windows: Rect[];
}
export type Side = "left" | "right";
export interface Pane {
  readonly w: number;
  readonly h: number;
  /** Narrowest it may become to fit. */
  readonly least: number;
  /** Without a side it stands in the middle. */
  readonly side?: Side;
}

const EDGE = 8,
  GAP = 14,
  /** Under the row at the top edge. */
  TOP = 64,
  /** Less than this is no window, so something gives way. */
  LEAST_HEIGHT = 360;
const areas = new WeakMap<object, WorkArea>();

/** Set at the start of a paint. A small screen or a phone has no such area. */
export function setWorkArea(
  canvas: object,
  area: Omit<WorkArea, "windows"> | undefined,
) {
  if (area && showsBeside(area.width, area.height))
    areas.set(canvas, { ...area, windows: [] });
  else areas.delete(canvas);
}
export const workArea = (canvas: object) => areas.get(canvas);
let store: PlacementStore | undefined;
/** Where the player has put windows on a wide screen, kept in this browser. */
export const placements = () =>
  (store ??= createPlacementStore(
    globalThis.localStorage,
    "sidereal-window-places",
  ));
export const areaKey = (area: WorkArea | undefined) =>
  area
    ? [area, ...area.taken]
        .flatMap((r) => ("x" in r ? [r.x, r.y, r.w, r.h] : [r.width, r.height]))
        .map(Math.round)
        .join()
    : "";

/** Half of what stays free for the person. */
const middle = ({ width }: WorkArea) => (width >= 1440 ? 95 : 65);
/** Room on each side of the person. */
export const sideWidth = (area: WorkArea) =>
  area.width / 2 - middle(area) - EDGE;

/** How far up and down a window of this height reaches between `x` and `x + w`. */
function span(area: WorkArea, x: number, w: number, h: number) {
  const over = area.taken.filter((r) => r.x < x + w && r.x + r.w > x);
  const least = Math.min(h, LEAST_HEIGHT, area.height - 260);
  for (;;) {
    let top = TOP,
      bottom = area.height - EDGE;
    for (const r of over)
      if (r.y + r.h / 2 < area.height / 2) top = Math.max(top, r.y + r.h);
      else bottom = Math.min(bottom, r.y);
    top += EDGE;
    bottom -= EDGE;
    if (bottom - top >= least || !over.length) return { top, bottom };
    over.shift();
  }
}
/** A tall screen has the windows at the height of the eyes. */
const eyes = ({ height }: WorkArea) =>
  TOP + EDGE + Math.max(0, Math.min(120, (height - 720) * 0.28));

/** The panes beside the person, the first of each side next to it. Undefined when they do not fit
 * without lying on each other. `stand`: windows that stay where they are. */
export function besidePerson(
  area: WorkArea,
  panes: readonly Pane[],
  stand: readonly Rect[] = [],
): Rect[] | undefined {
  const room = sideWidth(area),
    sides: Record<Side, number[]> = { left: [], right: [] };
  const needs = (list: readonly number[]) =>
    list.reduce((sum, i) => sum + panes[i]!.least, GAP * (list.length - 1));
  for (const [i, { side = "right" }] of panes.entries()) {
    const at = [side, side === "left" ? "right" : "left"] as const,
      free = at.find((s) => needs([...sides[s], i]) <= room);
    if (!free) return;
    sides[free].push(i);
  }
  const out: Rect[] = [];
  for (const side of ["left", "right"] as const) {
    const list = sides[side],
      spare = room - needs(list),
      wish = list.reduce((sum, i) => sum + panes[i]!.w - panes[i]!.least, 0),
      share = wish > spare ? spare / wish : 1;
    let from = middle(area);
    for (const i of list) {
      const { w: full, least, h } = panes[i]!,
        w = Math.floor(least + (full - least) * share);
      const at = () =>
        side === "right" ? area.width / 2 + from : area.width / 2 - from - w;
      for (const r of [...stand].sort((a, b) =>
        side === "right" ? a.x - b.x : b.x + b.w - a.x - a.w,
      ))
        if (r.x < at() + w + GAP && r.x + r.w + GAP > at())
          from =
            side === "right"
              ? r.x + r.w + GAP - area.width / 2
              : area.width / 2 - r.x + GAP;
      if (from + w > area.width / 2 - EDGE) return;
      out[i] = { x: Math.round(at()), y: 0, w, h };
      from += w + GAP;
    }
  }
  level(area, out);
  return out;
}
/** All start on one line, as high as the one with the most over it allows. */
function level(area: WorkArea, rects: readonly Rect[]) {
  const top = Math.max(...rects.map((r) => span(area, r.x, r.w, r.h).top));
  for (const r of rects) {
    r.y = Math.round(Math.max(top, eyes(area)));
    r.h = Math.min(r.h, roomDown(area, r));
  }
}
/** The height a window may have where it stands. */
export const roomDown = (area: WorkArea, { x, y, w, h }: Rect) =>
  Math.max(1, span(area, x, w, h).bottom - y);

/** The whole width between what stands above and below, for more windows than fit beside the person. */
export function clearRoom(area: WorkArea): Rect {
  const { top, bottom } = span(area, 0, area.width, area.height);
  return { x: 0, y: top - EDGE, w: area.width, h: bottom - top + EDGE * 2 };
}

/** One window by itself: beside the person, or in the middle when it is too wide for that. */
export function placeWindow(area: WorkArea, pane: Pane): Rect {
  const { w, h, side } = pane,
    // A little narrower is better than over the person.
    least = Math.max(pane.least, w * 0.84);
  if (side && least <= sideWidth(area))
    for (const at of [side, side === "left" ? "right" : "left"] as const) {
      const [beside] =
        besidePerson(
          area,
          [{ ...pane, least: Math.min(w, least), side: at }],
          area.windows,
        ) ?? [];
      if (beside) return beside;
    }
  const width = Math.min(w, area.width - EDGE * 2),
    centre = Math.round((area.width - width) / 2);
  const places = [centre, ...area.taken.map((r) => r.x + r.w + EDGE)]
    .filter((x) => x >= EDGE && x + width <= area.width - EDGE)
    .map((x) => ({ x, ...span(area, x, width, h) }));
  // Off the centre only where that gives it more of the height it asks for.
  let best = places[0]!;
  const tall = (p: typeof best) => Math.min(h, p.bottom - p.top);
  for (const p of places) if (tall(p) > tall(best)) best = p;
  // A tall one uses the room over it as well.
  const y = Math.round(
    Math.max(best.top, Math.min(eyes(area), best.bottom - tall(best))),
  );
  return { x: best.x, y, w: width, h: Math.min(h, best.bottom - y) };
}
