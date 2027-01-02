import { gameCursors } from "../../cursors";
import { drawGlassFocusRing } from "../../glass-focus";
import { fitMediaRect } from "../../glass-media";
import { onDark } from "../../later-builds";
import type { Rect } from "../../layout";
import type { CanvasKey, CanvasUI } from "../../toolkit";
import { palette } from "../../toolkit";
import { drawIconButton } from "../display/button";
import { drawIcon, type KitIcon } from "../display/icon";
import { alpha, chamfer, drawText, textWidth } from "../display/text";
import {
  clamp,
  ownsKeyboard,
  prefersReducedMotion,
  pushControl,
  targetSize,
} from "./interaction";

/** Metres in one flat frame, +X east and +Y north. */
export type MapPoint = readonly [x: number, y: number];
/** The place in the middle of the view, and metres per pixel. */
export interface MapCamera {
  x: number;
  y: number;
  scale: number;
}
export interface MapArea {
  readonly id: string;
  /** Closed outlines. An outline inside another cuts a hole. */
  readonly loops: readonly (readonly MapPoint[])[];
  readonly color?: string;
  /** open: a place people can go. quiet: shown, but not for them. hull and
   * plate: the vessel around the places. */
  readonly tone?: "open" | "quiet" | "hull" | "plate";
  readonly name?: string;
  /** Printed where the name has no room. */
  readonly short?: string;
  /** Spoken name. Left out, `name` is spoken. */
  readonly label?: string;
  readonly press?: boolean;
  /** 0 to 1 while a place comes into view. Left out, it is all there. */
  readonly shown?: number;
  /** A picture of the place: over its name where there is room, else alone. The name may then take two
   * lines, and `short` is not printed. */
  readonly symbol?: (ui: CanvasUI, r: Rect) => void;
}
export interface MapLine {
  readonly id: string;
  readonly points: readonly MapPoint[];
  readonly color: string;
  readonly width?: number;
  readonly dash?: readonly number[];
  readonly dim?: boolean;
  /** way: the route to walk, over everything but the names. door: a gap in a
   * wall. under: beneath the other lines, for walls. */
  readonly look?: "line" | "way" | "door" | "under";
}
export interface MapMark {
  readonly id: string;
  readonly at: MapPoint;
  readonly label: string;
  readonly icon?: KitIcon;
  readonly text?: string;
  readonly color?: string;
  readonly size?: number;
  /** The mark stands off its place this way, for a number outside a wall. */
  readonly push?: MapPoint;
  readonly press?: boolean;
  /** At the other end of a line of the chosen mark. */
  readonly linked?: boolean;
}
export interface MapScene {
  /** What "show all" fits: west, south, east, north. */
  readonly bounds: readonly [number, number, number, number];
  /** Metres per square. Left out, there is no grid. */
  readonly grid?: number;
  readonly areas?: readonly MapArea[];
  readonly lines?: readonly MapLine[];
  readonly marks?: readonly MapMark[];
  /** Marks that fall on each other step aside, each with a line to its place. */
  readonly spread?: boolean;
  /** Captions over the map, in pixels, that spread marks stay out of. */
  readonly keepClear?: readonly Rect[];
  readonly here?: {
    readonly at: MapPoint;
    readonly facing?: number;
    readonly label?: string;
  };
}
const recolour = (scene: MapScene, to: (color: string) => string): MapScene => {
  const all = <T extends { readonly color?: string }>(them?: readonly T[]) =>
    them?.map((it) => (it.color ? { ...it, color: to(it.color) } : it));
  const { areas, lines, marks } = scene;
  return {
    ...scene,
    ...{ areas: all(areas), lines: all(lines), marks: all(marks) },
  };
};
/** The view of this frame, for a caller that paints more than the scene. */
export interface MapFrame {
  readonly rect: Rect;
  readonly camera: Readonly<MapCamera>;
  readonly pixel: (p: MapPoint) => MapPoint;
  readonly place: (x: number, y: number) => MapPoint;
  /** Where the words, symbols and marks of this frame stand, so that a further label finds a free place. */
  readonly taken: Rect[];
  /** The symbol and name of an area. */
  readonly words: Map<string, Rect>;
}
/** The side of the symbol in the middle of an area. */
export const symbolSize = ({ w, h }: Rect) =>
  Math.round(clamp(Math.min(w, h) * 0.32, 20, 34));
/** Pixels that two boxes share. */
export const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
/** When moving a label around an obstacle, keep it in the visible part of its room if it fits. */
function visibleRoom(room: Rect, plot: Rect, block: Rect): Rect {
  const x = Math.max(room.x, plot.x),
    y = Math.max(room.y, plot.y),
    w = Math.min(room.x + room.w, plot.x + plot.w) - x,
    h = Math.min(room.y + room.h, plot.y + plot.h) - y;
  return w >= block.w && h >= block.h ? { x, y, w, h } : room;
}
/** Places in a room for a block that cannot stay in its middle, the nearest first. */
function asideIn(room: Rect, block: Rect): Rect[] {
  const dx = Math.max(0, (room.w - block.w) / 2 - 4),
    dy = Math.max(0, (room.h - block.h) / 2 - 3),
    steps = [0, -0.5, 0.5, -1, 1];
  return steps
    .flatMap((i) => steps.map((j) => [i * dx, j * dy] as const))
    .sort((a, b) => Math.hypot(...a) - Math.hypot(...b))
    .map(([x, y]) => ({ ...block, x: block.x + x, y: block.y + y }));
}
/** Of several places for a label, the first one that covers nothing, else the one that covers least. */
export function clearPlace(
  places: readonly Rect[],
  taken: readonly Rect[],
  within: Rect,
): Rect {
  let best = places[0]!,
    least = Infinity;
  for (const place of places) {
    const q = {
      ...place,
      x: clamp(
        place.x,
        within.x,
        Math.max(within.x, within.x + within.w - place.w),
      ),
      y: clamp(
        place.y,
        within.y,
        Math.max(within.y, within.y + within.h - place.h),
      ),
    };
    let covered = 0;
    for (const t of taken) covered += overlap(q, t);
    if (covered < least) [best, least] = [q, covered];
    if (!covered) break;
  }
  return best;
}
export interface MapViewProps {
  readonly selected?: string;
  readonly onSelect?: (id: string) => void;
  /** A press beside every mark and area, with the place under it. */
  readonly onPlace?: (at: MapPoint, x: number, y: number) => void;
  /** Right button, Enter, or a tap on a touch screen, which has no such button. */
  readonly onMenu?: (at: MapPoint, x: number, y: number) => void;
  /** Right button on an area or a mark, or on none of them. */
  readonly onContext?: (
    id: string | undefined,
    at: { readonly x: number; readonly y: number },
  ) => void;
  /** Painted on the paper, under the scene. */
  readonly under?: (frame: MapFrame) => void;
  /** Painted over the scene. */
  readonly over?: (frame: MapFrame) => void;
  /** Where the place is that `track` keeps in the middle. */
  readonly follow?: MapPoint;
  /** A quarter to the right, for a long place in a tall frame: see `fitShape`. */
  readonly turned?: boolean;
  /** An arrow to the north, in the corner at the top left. */
  readonly north?: boolean;
  /** The caller's tools and labels cover these places. */
  readonly tools?:
    false | { readonly bottom?: number; readonly bare?: boolean };
}

type XY = { x: number; y: number };
/** One scale for both directions, so nothing is ever stretched. `turned`: a quarter to the right, so
 * that north is on the right and east at the bottom. */
export const mapPixel = (v: MapCamera, r: Rect, p: XY, turned = false) => {
  const east = (p.x - v.x) / v.scale,
    north = (p.y - v.y) / v.scale;
  return {
    x: r.x + r.w / 2 + (turned ? north : east),
    y: r.y + r.h / 2 + (turned ? east : -north),
  };
};
export const mapPlace = (v: MapCamera, r: Rect, p: XY, turned = false) => {
  const right = (p.x - r.x - r.w / 2) * v.scale,
    down = (p.y - r.y - r.h / 2) * v.scale;
  return {
    x: v.x + (turned ? down : right),
    y: v.y + (turned ? right : -down),
  };
};
interface Size {
  readonly w: number;
  readonly h: number;
}
/** People keep their sense of direction in a map that stands as always, so turning has to gain this much. */
const TURN_GAIN = 1.4;
/** How large a picture of this shape gets in a frame, in pixels for one of its units, and whether it is
 * worth turning it a quarter for that. */
export function fitShape(shape: Size, frame: Size) {
  const room = {
      x: 0,
      y: 0,
      w: Math.max(1, frame.w),
      h: Math.max(1, frame.h),
    },
    fit = (w: number, h: number) => fitMediaRect(room, w, h, "contain").w / w,
    upright = fit(shape.w, shape.h),
    across = fit(shape.h, shape.w),
    turned = across >= upright * TURN_GAIN;
  return { turned, scale: turned ? across : upright };
}
/** An arrow to the north for a corner of a map, turned so far to the right, in radians. The letter is as
 * high as 0.44 of the box, so a box of 37 is the smallest that can be read. */
export function drawNorth(ui: CanvasUI, r: Rect, turn = 0) {
  const c = ui.ctx,
    size = Math.min(r.w, r.h),
    x = r.x + r.w / 2,
    y = r.y + r.h / 2;
  c.save();
  c.beginPath();
  c.arc(x, y, size / 2, 0, Math.PI * 2);
  c.fillStyle = alpha(MAP_PAPER, 0.86);
  c.fill();
  c.strokeStyle = alpha(palette.muted, 0.6);
  c.lineWidth = 1;
  c.stroke();
  c.translate(x, y);
  if (turn) c.rotate(turn);
  c.beginPath();
  c.moveTo(0, -size * 0.44);
  c.lineTo(size * 0.13, -size * 0.2);
  c.lineTo(-size * 0.13, -size * 0.2);
  c.closePath();
  c.fillStyle = palette.gold;
  c.fill();
  c.restore();
  // The letter stays upright, on the side away from the arrow.
  const letter = size * 0.44,
    back = size * 0.12;
  drawText(
    ui,
    "N",
    x - back * Math.sin(turn),
    y - letter * 0.62 + back * Math.cos(turn),
    { size: letter, align: "center", color: palette.text },
  );
}
/** Zoom about one pixel, which keeps its place. */
export function zoomCamera(
  v: MapCamera,
  r: Rect,
  p: XY,
  ratio: number,
  limits: readonly [min: number, max: number],
  turned = false,
): MapCamera {
  const anchor = mapPlace(v, r, p, turned);
  const scale = clamp(v.scale * ratio, limits[0], limits[1]);
  const k = scale / v.scale;
  return {
    x: anchor.x + (v.x - anchor.x) * k,
    y: anchor.y + (v.y - anchor.y) * k,
    scale,
  };
}
/** Between two views, with an even zoom about one fixed place. */
export function easeCamera(
  from: MapCamera,
  to: MapCamera,
  progress: number,
): MapCamera {
  const t = 1 - (1 - clamp(progress, 0, 1)) ** 3;
  if (t === 1) return { ...to };
  const scale = from.scale * (to.scale / from.scale) ** t;
  const k =
    to.scale === from.scale
      ? t
      : (scale - from.scale) / (to.scale - from.scale);
  return {
    scale,
    x: from.x + k * (to.x - from.x),
    y: from.y + k * (to.y - from.y),
  };
}

/** The dark ground of every map. */
export const MAP_PAPER = "#04101e";
/** The middle of an outline's box, and its size in metres. */
function extent(loops: MapArea["loops"]) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const loop of loops)
    for (const [x, y] of loop) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return { x0, y0, x1, y1 };
}
/** The box around the same outline on the screen, whichever way the map is turned. */
function boxOf(frame: MapFrame, loops: MapArea["loops"]): Rect {
  const e = extent(loops),
    [ax, ay] = frame.pixel([e.x0, e.y0]),
    [bx, by] = frame.pixel([e.x1, e.y1]);
  return {
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    w: Math.abs(bx - ax),
    h: Math.abs(by - ay),
  };
}

/**
 * One map for a ship's systems, a station's decks and a solar system. It pans
 * and zooms, and it draws places, lines and marks in metres. It knows nothing
 * of decks, wings or orbits: the caller chooses what to show, and turns every
 * wing into the same frame first.
 */
export function createMapView(
  ui: CanvasUI,
  id: string,
  options: {
    readonly label: string;
    /** Metres per pixel at the closest and the furthest view. */
    readonly limits: readonly [min: number, max: number];
    /** Pixels kept free around the scene when it is fitted, or beside it and
     * above and below it. */
    readonly margin?: number | readonly [x: number, y: number];
    /** More of them on the right, where the zoom buttons stand. */
    readonly side?: number;
    /** Ids of the controls for places. Left out, they start with `id`. */
    readonly areaId?: (id: string) => string;
    readonly markId?: (id: string) => string;
    readonly reducedMotion?: () => boolean;
    /** Left out of the order of Tab and of a controller: for a map whose things are a step each. */
    readonly skipTab?: boolean;
  },
) {
  const still = options.reducedMotion ?? prefersReducedMotion,
    areaId = options.areaId ?? ((key: string) => `${id}-area-${key}`),
    markId = options.markId ?? ((key: string) => `${id}-mark-${key}`);
  let camera: MapCamera = { x: 0, y: 0, scale: 1 };
  let box: Rect = { x: 0, y: 0, w: 0, h: 0 };
  let bounds: MapScene["bounds"] = [0, 0, 1, 1];
  /** Fitted until someone moves the map, so a resize keeps it whole. */
  let fitted = true;
  /** The followed place stays in the middle until someone moves the map. */
  let tracking = false;
  let turned = false;
  /** Stairs, lifts and other marks of this frame at their own places: names stand beside them. */
  let standing: Rect[] = [];
  let glide:
    { at: number; from: MapCamera; to: MapCamera; ms: number } | undefined;
  const [closest, furthest] = options.limits;

  const whole = (): MapCamera => {
    const [x0, y0, x1, y1] = bounds,
      margin = options.margin ?? 24,
      [padX, padY] = typeof margin === "number" ? [margin, margin] : margin,
      side = options.side ?? 0;
    const [across, up] = turned ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
    const scale = clamp(
      Math.max(
        across / Math.max(1, box.w - 2 * padX - side),
        up / Math.max(1, box.h - 2 * padY),
      ),
      closest,
      furthest,
    );
    return {
      x: (x0 + x1 + (turned ? 0 : side * scale)) / 2,
      y: (y0 + y1 + (turned ? side * scale : 0)) / 2,
      scale,
    };
  };
  const go = (to: MapCamera, ms = 180) => {
    if (still() || !box.w) {
      camera = to;
      glide = undefined;
    } else glide = { at: performance.now(), from: { ...camera }, to, ms };
    ui.invalidate();
  };
  const pan = (dx: number, dy: number) => {
    fitted = tracking = false;
    glide = undefined;
    const { scale } = camera;
    camera = {
      x: camera.x - (turned ? dy : dx) * scale,
      y: camera.y + (turned ? -dx : dy) * scale,
      scale,
    };
    ui.invalidate();
  };
  const zoom = (
    ratio: number,
    at: XY = { x: box.x + box.w / 2, y: box.y + box.h / 2 },
  ) => {
    fitted = false;
    if (tracking) {
      // Zooming out never loses the followed place; zooming in on another one does.
      const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      if (ratio > 1 || Math.hypot(at.x - centre.x, at.y - centre.y) < 40)
        at = centre;
      else tracking = false;
    }
    const target = (glide?.to.scale ?? camera.scale) * ratio;
    go(
      zoomCamera(
        camera,
        box,
        at,
        target / camera.scale,
        options.limits,
        turned,
      ),
    );
  };
  const fit = () => {
    fitted = true;
    tracking = false;
    go(whole(), 340);
  };
  const key = (e: CanvasKey) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !ownsKeyboard(ui)) return false;
    const step = 60;
    const moves: Record<string, () => void> = {
      ArrowLeft: () => pan(step, 0),
      ArrowRight: () => pan(-step, 0),
      ArrowUp: () => pan(0, step),
      ArrowDown: () => pan(0, -step),
      "+": () => zoom(0.7),
      "=": () => zoom(0.7),
      "-": () => zoom(1 / 0.7),
      Home: fit,
      "0": fit,
    };
    const run = moves[e.key];
    run?.();
    return !!run;
  };

  function drawGrid(frame: MapFrame, metres: number) {
    // Squares that would be too small to count merge into larger ones.
    const step =
      (metres * Math.max(1, Math.ceil((14 * camera.scale) / metres))) /
      camera.scale;
    const c = ui.ctx,
      { rect: r } = frame,
      [ox, oy] = frame.pixel([0, 0]);
    const first = (from: number, origin: number) =>
      from + ((((origin - from) % step) + step) % step);
    c.strokeStyle = alpha(palette.line, 0.16);
    c.lineWidth = 1;
    c.beginPath();
    for (let x = first(r.x, ox); x < r.x + r.w; x += step) {
      c.moveTo(x, r.y);
      c.lineTo(x, r.y + r.h);
    }
    for (let y = first(r.y, oy); y < r.y + r.h; y += step) {
      c.moveTo(r.x, y);
      c.lineTo(r.x + r.w, y);
    }
    c.stroke();
  }
  function trace(frame: MapFrame, points: readonly MapPoint[]) {
    points.forEach((p, i) => {
      const [x, y] = frame.pixel(p);
      if (i) ui.ctx.lineTo(x, y);
      else ui.ctx.moveTo(x, y);
    });
  }
  function drawArea(frame: MapFrame, area: MapArea, on: boolean) {
    const c = ui.ctx,
      tone = area.tone ?? "open",
      vessel = tone === "hull" || tone === "plate";
    const color =
      area.color ??
      (tone === "quiet" || tone === "plate" ? palette.muted : palette.blue);
    const over = !!area.press && ui.hover === areaId(area.id);
    if (area.shown === 0) return;
    c.save();
    c.globalAlpha = area.shown ?? 1;
    c.beginPath();
    for (const loop of area.loops) {
      trace(frame, loop);
      c.closePath();
    }
    c.fillStyle = alpha(
      color,
      vessel ? 0.2 : tone === "quiet" ? 0.09 : on ? 0.55 : over ? 0.42 : 0.24,
    );
    c.fill("evenodd");
    c.strokeStyle = alpha(
      color,
      tone === "quiet" ? 0.3 : tone === "plate" ? 0.45 : on ? 1 : 0.7,
    );
    c.lineWidth = on ? 2.5 : vessel ? 1.7 : 1.2;
    c.stroke();
    c.restore();
    if (!area.press) return;
    pushControl(ui, {
      id: areaId(area.id),
      label: area.label ?? area.name ?? area.id,
      rect: boxOf(frame, area.loops),
      a11y: {
        role: "button",
        label: area.label ?? area.name ?? area.id,
        selected: on,
      },
      action: () => props?.onSelect?.(area.id),
      context: (e) => props?.onContext?.(area.id, e),
      drag: pan,
      dragCursor: gameCursors().pan,
      drop: () => {},
      key,
      wheel,
    });
  }
  function drawLine(frame: MapFrame, line: MapLine, edge = false) {
    const c = ui.ctx;
    c.beginPath();
    trace(frame, line.points);
    c.lineJoin = c.lineCap = "round";
    c.globalAlpha = line.dim ? 0.55 : 1;
    if (edge) {
      c.strokeStyle = MAP_PAPER;
      c.lineWidth = 8;
      c.stroke();
      c.globalAlpha = 1;
      return;
    }
    c.setLineDash([...(line.dash ?? [])]);
    c.strokeStyle = line.color;
    c.lineWidth =
      line.width ?? (line.look === "way" ? 4 : line.look === "door" ? 3 : 1.7);
    c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;
  }
  /** The symbol with the name under it, or the symbol alone in a small place. */
  function drawSymbol(frame: MapFrame, area: MapArea, on: boolean) {
    const at = boxOf(frame, area.loops),
      { w, h } = at,
      [x, y] = [at.x + w / 2, at.y + h / 2],
      size = Math.round(clamp(Math.min(w / 8, h / 4), 15, 20)),
      line = size + 4,
      mark = symbolSize(at);
    const lines = area.name ? ui.wrap(area.name, w - 10, size, "label") : [];
    const fits =
      lines.length > 0 &&
      lines.length <= 2 &&
      lines.every((text) => textWidth(ui, text.trimEnd(), size) <= w - 8);
    const words = fits ? lines.length * line : 0,
      both = fits && words + mark + 6 <= h - 6,
      wide = Math.max(
        0,
        ...lines.map((text) => textWidth(ui, text.trimEnd(), size)),
      ),
      small = Math.min(w, h) >= 22,
      c = ui.ctx;
    /** With the symbol and the name, the name alone, the symbol alone. */
    const kinds: { symbol: boolean; name: boolean; w: number; h: number }[] =
      [];
    if (both)
      kinds.push({
        symbol: true,
        name: true,
        w: Math.max(mark, wide),
        h: words + mark + 4,
      });
    if (fits && words <= h - 4)
      kinds.push({ symbol: false, name: true, w: wide, h: words });
    if (small && (!kinds.length || standing.length))
      kinds.push({ symbol: true, name: false, w: mark, h: mark });
    if (!kinds.length) return;
    let best = { kind: kinds[0]!, block: at, covered: Infinity };
    for (const kind of kinds) {
      const middle = {
          x: x - kind.w / 2,
          y: y - kind.h / 2,
          w: kind.w,
          h: kind.h,
        },
        block = standing.some((t) => overlap(middle, t))
          ? clearPlace(
              asideIn(at, middle),
              standing,
              visibleRoom(at, frame.rect, middle),
            )
          : middle,
        covered = standing.reduce((sum, t) => sum + overlap(block, t), 0);
      if (covered < best.covered) best = { kind, block, covered };
      if (!covered) break;
    }
    // A small room full of lifts: they say what it is, a symbol half under them does not.
    if (best.covered > 12 && !best.kind.name && !on) return;
    const { kind, block } = best,
      cx = block.x + block.w / 2;
    frame.taken.push(block);
    frame.words.set(area.id, block);
    c.save();
    c.globalAlpha = area.shown ?? 1;
    if (kind.symbol)
      area.symbol!(ui, { x: cx - mark / 2, y: block.y, w: mark, h: mark });
    if (kind.name)
      lines.forEach((text, i) =>
        drawText(
          ui,
          text.trimEnd(),
          cx,
          block.y + (kind.symbol ? mark + 4 : 0) + i * line,
          {
            size,
            align: "center",
            color: area.tone === "quiet" && !on ? palette.muted : palette.text,
          },
        ),
      );
    c.restore();
  }
  function drawName(frame: MapFrame, area: MapArea, on: boolean) {
    if (area.shown === 0) return;
    if (area.symbol) return drawSymbol(frame, area, on);
    if (!area.name && !area.short) return;
    const at = boxOf(frame, area.loops),
      { w, h } = at,
      size = on ? 14 : 13;
    const text =
      area.name && h > 18 && textWidth(ui, area.name, size) + 8 < w
        ? area.name
        : area.short && h > 14 && textWidth(ui, area.short, 12) + 4 < w
          ? area.short
          : "";
    if (!text) return;
    drawText(ui, text, at.x + w / 2, at.y + h / 2 - size * 0.6, {
      size: text === area.name ? size : 12,
      align: "center",
      color: area.tone === "quiet" ? palette.muted : palette.text,
    });
  }

  /** The box of a mark at its own place. */
  function markBox(frame: MapFrame, mark: MapMark) {
    const [ax, ay] = frame.pixel(mark.at),
      h = mark.size ?? clamp(0.85 / camera.scale, 25, 34),
      w = mark.icon ? h : Math.max(h, textWidth(ui, mark.text ?? "", 13) + 10),
      [east, north] = mark.push ?? [0, 0],
      [px, py] = turned ? [north, east] : [east, -north],
      cx = ax + px * (w / 2 + 3),
      cy = ay + py * (h / 2 + 3);
    return { ax, ay, cx, cy, w, h };
  }
  /** Every mark's box. Crowded marks look for the nearest free place. */
  function placeMarks(frame: MapFrame, scene: MapScene) {
    const taken: Rect[] = [...(scene.keepClear ?? [])],
      numbers: Rect[] = [];
    const r = frame.rect;
    return (scene.marks ?? []).map((mark) => {
      const { ax, ay, cx, cy, w, h } = markBox(frame, mark);
      const at = (dx: number, dy: number): Rect => ({
        x: clamp(cx - w / 2 + dx, r.x, Math.max(r.x, r.x + r.w - w)),
        y: clamp(cy - h / 2 + dy, r.y, Math.max(r.y, r.y + r.h - h)),
        w,
        h,
      });
      const free = (q: Rect) =>
        taken.every(
          (t) =>
            q.x >= t.x + t.w + 2 ||
            t.x >= q.x + q.w + 2 ||
            q.y >= t.y + t.h + 2 ||
            t.y >= q.y + q.h + 2,
        );
      const inside =
        ax >= r.x - w &&
        ax <= r.x + r.w + w &&
        ay >= r.y - h &&
        ay <= r.y + r.h + h;
      let spot: Rect = { x: cx - w / 2, y: cy - h / 2, w, h };
      if (inside && !scene.spread) {
        // Beside the name of a room, never on it, if a small step is enough.
        const hit = mark.push
          ? undefined
          : [...frame.words.values()].find(
              (t) =>
                spot.x < t.x + t.w &&
                t.x < spot.x + w &&
                spot.y < t.y + t.h &&
                t.y < spot.y + h,
            );
        if (hit) {
          // It stays in its own room: a stair in the next one would be a lie.
          const home = scene.areas
            ?.map(({ loops }) => extent(loops))
            .find(
              (e) =>
                mark.at[0] >= e.x0 &&
                mark.at[0] <= e.x1 &&
                mark.at[1] >= e.y0 &&
                mark.at[1] <= e.y1,
            );
          const steps = [
            [0, hit.y + hit.h + 1 - spot.y],
            [0, hit.y - h - 1 - spot.y],
            [hit.x + hit.w + 2 - spot.x, 0],
            [hit.x - w - 2 - spot.x, 0],
          ] as const;
          const far = ([dx, dy]: readonly [number, number]) =>
            Math.abs(dx + dy);
          const step = steps
            .filter((s) => {
              if (far(s) > h * 1.5) return false;
              if (!home) return true;
              const [px, py] = frame.place(cx + s[0], cy + s[1]);
              return (
                px >= home.x0 && px <= home.x1 && py >= home.y0 && py <= home.y1
              );
            })
            .sort((a, b) => far(a) - far(b))[0];
          if (step)
            spot = { ...spot, x: spot.x + step[0], y: spot.y + step[1] };
        }
        // Two berths side by side in one wall: the second number moves along the wall.
        const next = mark.push && numbers.find((t) => overlap(t, spot) > 0);
        if (next) {
          const along = turned ? mark.push![0] === 0 : mark.push![0] !== 0;
          if (along)
            spot.y = spot.y < next.y ? next.y - h - 2 : next.y + next.h + 2;
          else spot.x = spot.x < next.x ? next.x - w - 2 : next.x + next.w + 2;
        }
        if (mark.push) numbers.push(spot);
        frame.taken.push(spot);
      }
      if (scene.spread && inside) {
        spot = at(0, 0);
        search: for (let ring = 0; ring <= 5; ring++)
          for (let dy = -ring; dy <= ring; dy++)
            for (let dx = -ring; dx <= ring; dx++) {
              if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
              const test = at(dx * (w + 4), dy * (h + 4));
              if (free(test)) {
                spot = test;
                break search;
              }
            }
        taken.push(spot);
      }
      return { mark, spot, ax, ay, inside };
    });
  }
  function drawMark(
    { mark, spot, ax, ay }: ReturnType<typeof placeMarks>[number],
    on: boolean,
  ) {
    const c = ui.ctx,
      cx = spot.x + spot.w / 2,
      cy = spot.y + spot.h / 2,
      key = markId(mark.id);
    const over = !!mark.press && ui.hover === key;
    const color = mark.color ?? palette.blue;
    if (!mark.push && Math.hypot(ax - cx, ay - cy) > spot.h) {
      c.strokeStyle = on ? palette.text : alpha(palette.muted, 0.8);
      c.lineWidth = 1;
      c.beginPath();
      c.moveTo(ax, ay);
      c.lineTo(cx, cy);
      c.stroke();
    }
    chamfer(ui, spot, 5);
    c.fillStyle = MAP_PAPER;
    c.fill();
    c.fillStyle = alpha(color, on ? 0.5 : over ? 0.34 : 0.16);
    c.fill();
    c.strokeStyle = on
      ? palette.text
      : over || mark.linked
        ? color
        : alpha(color, 0.65);
    c.lineWidth = on || mark.linked ? 2 : 1;
    c.stroke();
    const ink = on || over ? palette.text : color;
    if (mark.icon) {
      const s = Math.round(spot.h * 0.64);
      drawIcon(ui, { x: cx - s / 2, y: cy - s / 2, w: s, h: s }, mark.icon, {
        color: ink,
      });
    } else if (mark.text)
      drawText(ui, mark.text, cx, cy - 8, {
        size: 13,
        align: "center",
        color: on || over ? palette.text : mark.color ? ink : palette.text,
      });
  }
  function drawHere(frame: MapFrame, here: NonNullable<MapScene["here"]>) {
    const c = ui.ctx,
      [x, y] = frame.pixel(here.at),
      r = frame.rect;
    if (here.facing !== undefined) {
      c.save();
      c.translate(x, y);
      c.rotate((turned ? Math.PI / 2 : 0) - here.facing);
      c.beginPath();
      c.moveTo(0, -17);
      c.lineTo(6, -7);
      c.lineTo(-6, -7);
      c.closePath();
      c.fillStyle = palette.red;
      c.fill();
      c.restore();
    }
    c.beginPath();
    c.arc(x, y, 7, 0, Math.PI * 2);
    c.fillStyle = palette.red;
    c.fill();
    c.strokeStyle = palette.text;
    c.lineWidth = 2.5;
    c.stroke();
    if (!still()) {
      // One slow ring. It asks for frames only while the map is on screen.
      const t = (performance.now() % 2400) / 2400;
      c.beginPath();
      c.arc(x, y, 8 + t * 14, 0, Math.PI * 2);
      c.strokeStyle = alpha(palette.red, 0.8 * (1 - t));
      c.lineWidth = 2;
      c.stroke();
      ui.wake(60);
    }
    // Out of the picture: no name at the edge for somebody who is not there.
    if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return;
    const label = here.label ?? "You are here",
      w = textWidth(ui, label, 14) + 16;
    const h = 24;
    frame.taken.push({ x: x - 9, y: y - 9, w: 18, h: 18 });
    const b = clearPlace(
      // Beside the point, then a little higher or lower, then over or under it.
      [
        ...[0, -22, 22, -34, 34].flatMap((dy) => [
          { x: x + 14, y: y - 12 + dy, w, h },
          { x: x - 14 - w, y: y - 12 + dy, w, h },
        ]),
        { x: x - w / 2, y: y - 14 - h, w, h },
        { x: x - w / 2, y: y + 14, w, h },
        { x: x - w / 2, y: y - 40 - h, w, h },
        { x: x - w / 2, y: y + 40, w, h },
      ],
      frame.taken,
      r,
    );
    frame.taken.push(b);
    c.fillStyle = palette.red;
    chamfer(ui, b, 6);
    c.fill();
    drawText(ui, label, b.x + 8, b.y + 4, { size: 14, color: MAP_PAPER });
  }

  let props: MapViewProps | undefined;
  const wheel = (dy: number) => {
    if (dy) zoom(1.4 ** clamp(dy / 100, -2, 2), ui.pointerPosition());
    return true;
  };
  return {
    get camera(): Readonly<MapCamera> {
      return camera;
    },
    /** It shows the whole scene, and nobody moved it since. */
    get fitted() {
      return fitted;
    },
    /** The followed place is in the middle, and nobody moved the map since. */
    get tracking() {
      return tracking;
    },
    /** Where the view is, or where it is on its way to. */
    get target(): Readonly<MapCamera> {
      return glide?.to ?? camera;
    },
    /** A move is under way, so every frame must be painted. */
    get moving() {
      return !!glide;
    },
    zoom,
    fit,
    /** Fit a new layer before its first paint, when the previous bounds are still installed. */
    fitBounds(next: MapScene["bounds"]) {
      bounds = next;
      fit();
    },
    /** Move to a place. Without a scale the zoom stays. */
    focus(at: MapPoint, scale = camera.scale, ms = 340) {
      fitted = tracking = false;
      go({ x: at[0], y: at[1], scale: clamp(scale, closest, furthest) }, ms);
    },
    /** Move to the place in `follow`, and stay with it. */
    track(at: MapPoint, scale = camera.scale, ms = 340) {
      this.focus(at, scale, ms);
      tracking = true;
    },
    /** Show this view at once, and glide on to another if one is given. */
    start(from: MapCamera, to?: MapCamera, ms = 440) {
      fitted = tracking = false;
      camera = { ...from };
      glide = undefined;
      if (to && !still())
        glide = { at: performance.now(), from: { ...from }, to, ms };
      else if (to) camera = { ...to };
      ui.invalidate();
    },
    draw(r: Rect, scene: MapScene, p: MapViewProps = {}) {
      return onDark((to) => paint(r, to ? recolour(scene, to) : scene, p));
    },
  };
  function paint(r: Rect, scene: MapScene, p: MapViewProps) {
    ui.phone?.pinch(ui, id, zoom);
    props = p;
    box = r;
    turned = !!p.turned;
    bounds = scene.bounds;
    if (tracking && p.follow) {
      const [x, y] = p.follow;
      if (glide) glide.to = { ...glide.to, x, y };
      else camera = { ...camera, x, y };
    }
    if (glide) {
      const t = (performance.now() - glide.at) / glide.ms;
      camera = easeCamera(glide.from, glide.to, t);
      if (t >= 1) glide = undefined;
      else ui.wake(60);
    } else if (fitted) camera = whole();
    const view = { ...camera };
    const frame: MapFrame = {
      rect: r,
      camera: view,
      pixel: ([x, y]) => {
        const at = mapPixel(view, r, { x, y }, turned);
        return [at.x, at.y];
      },
      place: (x, y) => {
        const at = mapPlace(view, r, { x, y }, turned);
        return [at.x, at.y];
      },
      taken: [],
      words: new Map(),
    };
    const north = { x: r.x + 8, y: r.y + 8, w: 38, h: 38 };
    if (p.north) frame.taken.push(north);
    const c = ui.ctx;
    ui.scrollRegion(r, () => {
      c.save();
      c.fillStyle = MAP_PAPER;
      c.fillRect(r.x, r.y, r.w, r.h);
      pushControl(ui, {
        id: `${id}-plot`,
        label: options.label,
        rect: r,
        skipTab: options.skipTab,
        drag: pan,
        // A pan must never also press what is under the pointer.
        drop: () => {},
        key,
        wheel,
        cursor: gameCursors().precise,
        dragCursor: gameCursors().pan,
        action: (e) => e && p.onPlace?.(frame.place(e.x, e.y), e.x, e.y),
        actionsOnActivate: !!p.onMenu,
        context: (e) => {
          // The keyboard names the plot's corner; the middle is what it shows.
          const [x, y] =
            e.x < r.x + r.w ? [e.x, e.y] : [r.x + r.w / 2, r.y + r.h / 2];
          p.onMenu?.(frame.place(x, y), x, y);
          p.onContext?.(undefined, { x, y });
        },
      });
      if (scene.grid) drawGrid(frame, scene.grid);
      p.under?.(frame);
      const areas = scene.areas ?? [],
        lines = scene.lines ?? [];
      const chosen = areas.find((a) => a.id === p.selected);
      for (const area of areas)
        if (area !== chosen) drawArea(frame, area, false);
      if (chosen) drawArea(frame, chosen, true);
      // A way in pieces gets all its dark edge first, so no joint shows.
      for (const look of ["under", "door", "line", "edge", "way"])
        for (const line of lines)
          if ((line.look ?? "line") === (look === "edge" ? "way" : look))
            drawLine(frame, line, look === "edge");
      standing = scene.spread
        ? []
        : (scene.marks ?? []).map((mark) => {
            const { cx, cy, w, h } = markBox(frame, mark);
            return { x: cx - w / 2, y: cy - h / 2, w, h };
          });
      if (p.north) standing.push(north);
      for (const area of areas) drawName(frame, area, area === chosen);
      const marks = placeMarks(frame, scene).filter((m) => m.inside);
      marks.sort(
        (a, b) =>
          Number(a.mark.id === p.selected) - Number(b.mark.id === p.selected),
      );
      for (const placed of marks) {
        const { mark, spot } = placed,
          on = mark.id === p.selected,
          key_ = markId(mark.id);
        drawMark(placed, on);
        if (!mark.press) continue;
        pushControl(ui, {
          id: key_,
          label: mark.label,
          rect: spot,
          a11y: { role: "button", label: mark.label, selected: on },
          action: () => p.onSelect?.(mark.id),
          context: (e) => p.onContext?.(mark.id, e),
          drag: pan,
          dragCursor: gameCursors().pan,
          drop: () => {},
          key,
          wheel,
        });
        if (ui.focus === key_ && ui.keyboard)
          drawGlassFocusRing(ui, spot, { inset: -3 });
      }
      if (scene.here) drawHere(frame, scene.here);
      p.over?.(frame);
      if (p.north) drawNorth(ui, north, turned ? Math.PI / 2 : 0);
      c.restore();
    });
    if (p.tools !== false) {
      const s = ui.phone ? 48 : targetSize(ui, 34),
        gap = ui.phone ? 8 : 4,
        x = r.x + r.w - s - 10,
        y = r.y + r.h - 10 - (p.tools?.bottom ?? 0);
      const tools: [string, KitIcon, string, () => void, boolean][] = [
        ["in", "zoom-in", "Zoom in", () => zoom(0.5), view.scale <= closest],
        ["out", "zoom-out", "Zoom out", () => zoom(2), view.scale >= furthest],
        ["fit", "fullscreen", "Show all", fit, false],
      ];
      tools.forEach(([name, icon, label, run, off], i) =>
        drawIconButton(
          ui,
          `${id}-${name}`,
          icon,
          label,
          { x, y: y - (tools.length - i) * (s + gap) + gap, w: s, h: s },
          run,
          {
            variant: p.tools && p.tools.bare ? "ghost" : "secondary",
            bare: p.tools && p.tools.bare,
            disabled: off,
          },
        ),
      );
    }
    return frame;
  }
}
export type MapView = ReturnType<typeof createMapView>;
