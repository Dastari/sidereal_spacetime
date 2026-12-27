import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { uiTheme } from "@sidereal/ui/theme";

const { space } = uiTheme;

export function inset(r: Rect, x: number, y = x): Rect {
  return {
    x: r.x + x,
    y: r.y + y,
    w: Math.max(0, r.w - x * 2),
    h: Math.max(0, r.h - y * 2),
  };
}

/** Hands out full-width rows from top to bottom and tracks the height used. */
export function createStack(r: Rect, gap: number = space.sm) {
  let y = r.y;
  let started = false;
  return {
    next(h: number, spacing = gap): Rect {
      if (started) y += spacing;
      started = true;
      const row = { x: r.x, y, w: r.w, h };
      y += h;
      return row;
    },
    /** Extra room before the next row. */
    space(h: number) {
      y += h;
    },
    get y() {
      return y;
    },
    get height() {
      return y - r.y;
    },
    /** What is left below the rows so far. */
    rest(spacing = gap): Rect {
      const top = started ? y + spacing : y;
      return { x: r.x, y: top, w: r.w, h: Math.max(0, r.y + r.h - top) };
    },
  };
}

/** Place tracks side by side. A number is a fixed width; `{ grow }` shares what
 * is left. Fixed tracks shrink together when the row is too narrow. */
export function row(
  r: Rect,
  tracks: readonly (number | { readonly grow: number })[],
  gap: number = space.sm,
): Rect[] {
  const room = Math.max(0, r.w - gap * Math.max(0, tracks.length - 1));
  let fixed = 0,
    grow = 0;
  for (const t of tracks)
    if (typeof t === "number") fixed += Math.max(0, t);
    else grow += Math.max(0, t.grow);
  const shrink = fixed > room ? room / fixed : 1;
  const free = Math.max(0, room - fixed);
  let x = r.x;
  return tracks.map((t) => {
    const w =
      typeof t === "number"
        ? Math.max(0, t) * shrink
        : grow
          ? (free * Math.max(0, t.grow)) / grow
          : 0;
    const cell = { x, y: r.y, w, h: r.h };
    x += w + gap;
    return cell;
  });
}

/** Flow items of known widths onto as many lines as they need. */
export function wrapRow(
  r: Rect,
  widths: readonly number[],
  height: number,
  gap: number = space.sm,
) {
  let x = r.x,
    y = r.y;
  const rects = widths.map((width) => {
    const w = Math.min(width, r.w);
    if (x > r.x && x + w > r.x + r.w + 0.01) {
      x = r.x;
      y += height + gap;
    }
    const cell = { x, y, w, h: height };
    x += w + gap;
    return cell;
  });
  return { rects, height: widths.length ? y + height - r.y : 0 };
}

/** Equal columns of at least `minimum`, as many as fit. */
export function autoGrid(
  r: Rect,
  count: number,
  options: {
    readonly minimum: number;
    readonly height: number;
    readonly gap?: number;
    readonly maximumColumns?: number;
  },
) {
  const gap = options.gap ?? space.md;
  const columns = Math.max(
    1,
    Math.min(
      options.maximumColumns ?? Infinity,
      Math.floor((r.w + gap) / (options.minimum + gap)),
    ),
  );
  const w = Math.max(0, (r.w - gap * (columns - 1)) / columns);
  const rows = Math.ceil(count / columns);
  return {
    columns,
    height: rows ? rows * (options.height + gap) - gap : 0,
    rects: Array.from({ length: count }, (_, i) => ({
      x: r.x + (i % columns) * (w + gap),
      y: r.y + Math.floor(i / columns) * (options.height + gap),
      w,
      h: options.height,
    })),
  };
}

/** Align a box inside another. 0 is left or top, 0.5 centre, 1 right or bottom. */
export function place(r: Rect, w: number, h: number, x = 0.5, y = 0.5): Rect {
  return { x: r.x + (r.w - w) * x, y: r.y + (r.h - h) * y, w, h };
}

/** The largest box with this width-to-height ratio inside `r`. */
export function aspectRect(r: Rect, ratio: number, x = 0.5, y = 0.5): Rect {
  if (!(ratio > 0)) return { ...r };
  const w = Math.min(r.w, r.h * ratio);
  return place(r, w, w / ratio, x, y);
}

/** Control height for a size. Touch raises small controls to a full target. */
export function controlHeight(
  ui: Pick<CanvasUI, "pointerType"> & { readonly phone?: unknown },
  size: ControlSize = "md",
) {
  const { control } = uiTheme;
  // A phone has touch sizes before the first touch too, so nothing grows then.
  return ui.phone || ui.pointerType === "touch"
    ? Math.max(control.touch, control[size])
    : control[size];
}
export type ControlSize = "sm" | "md" | "lg" | "xl";
