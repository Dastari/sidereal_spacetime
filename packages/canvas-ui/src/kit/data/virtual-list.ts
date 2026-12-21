import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import {
  createCollection,
  type CollectionLayout,
  type CollectionProps,
} from "./collection";
import { clamp } from "./interaction";

/** Last index whose start is at or before `value`. */
function locate(starts: ArrayLike<number>, count: number, value: number) {
  let lo = 0,
    hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= value) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Rows in one column. A fixed height needs no per-row work at all. */
export function listLayout(
  count: number,
  width: number,
  height: number | ((index: number) => number),
  gap = 0,
): CollectionLayout {
  const step = (i: number, _dx: number, dy: number) =>
    clamp(i + dy, 0, Math.max(0, count - 1));
  if (typeof height === "number") {
    const pitch = height + gap;
    return {
      height: Math.max(0, count * pitch - gap),
      rect: (i) => ({ x: 0, y: i * pitch, w: width, h: height }),
      range: (top, bottom) => [
        clamp(Math.floor(top / pitch), 0, count),
        clamp(Math.ceil(bottom / pitch), 0, count),
      ],
      step,
    };
  }
  const starts = new Float64Array(count + 1);
  for (let i = 0; i < count; i++) starts[i + 1] = starts[i] + height(i) + gap;
  return {
    height: Math.max(0, starts[count] - gap),
    rect: (i) => ({
      x: 0,
      y: starts[i],
      w: width,
      h: starts[i + 1] - starts[i] - gap,
    }),
    range: (top, bottom) =>
      count
        ? [
            locate(starts, count, top),
            Math.min(count, locate(starts, count, bottom) + 1),
          ]
        : [0, 0],
    step,
  };
}

export interface VirtualListProps<T> extends CollectionProps<T> {
  /** One height, or a height per row for the given width. */
  readonly rowHeight:
    number | ((item: T, index: number, width: number) => number);
  readonly gap?: number;
}
export function createVirtualList<T>(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    reducedMotion?: () => boolean;
    /** Keep the newest row in view while it is already at the end. */
    anchor?: "start" | "end";
    shade?: boolean;
    placeholder?: number;
    /** Hold rows on screen still when others arrive above them. */
    keepPlace?: "always" | "scrolled";
  },
) {
  const list = createCollection<T>(ui, id, {
    placeholder: 44,
    ...options,
    layout: (props, width) => {
      const { rowHeight, items, gap } = props as VirtualListProps<T>;
      return listLayout(
        items.length,
        width,
        typeof rowHeight === "number"
          ? rowHeight
          : (i) => rowHeight(items[i], i, width),
        gap,
      );
    },
  });
  return list as Omit<typeof list, "draw"> & {
    draw: (r: Rect, props: VirtualListProps<T>) => void;
  };
}
export type VirtualList<T> = ReturnType<typeof createVirtualList<T>>;

/** Equal cells in as many columns as fit. */
export function gridLayout(
  count: number,
  width: number,
  minimum: number,
  height: number | ((width: number) => number),
  gap: number,
): CollectionLayout {
  const columns = Math.max(1, Math.floor((width + gap) / (minimum + gap)));
  const w = (width - gap * (columns - 1)) / columns,
    h = typeof height === "number" ? height : height(w),
    pitch = h + gap,
    rows = Math.ceil(count / columns);
  return {
    height: Math.max(0, rows * pitch - gap),
    rect: (i) => ({
      x: (i % columns) * (w + gap),
      y: Math.floor(i / columns) * pitch,
      w,
      h,
    }),
    range: (top, bottom) => [
      clamp(Math.floor(top / pitch) * columns, 0, count),
      clamp(Math.ceil(bottom / pitch) * columns, 0, count),
    ],
    step: (i, dx, dy) => {
      const next = i + dx + dy * columns;
      // Down from a full row into a shorter last one lands on its final cell.
      if (next >= count)
        return Math.floor(i / columns) < rows - 1 ? count - 1 : i;
      return next < 0 ? i : next;
    },
  };
}

export interface VirtualGridProps<T> extends CollectionProps<T> {
  readonly minColumn: number;
  /** Cell height, or a height for the resolved column width. */
  readonly cellHeight: number | ((width: number) => number);
  readonly gap?: number;
}
export function createVirtualGrid<T>(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const grid = createCollection<T>(ui, id, {
    ...options,
    layout: (props, width) => {
      const p = props as VirtualGridProps<T>;
      return gridLayout(
        p.items.length,
        width,
        p.minColumn,
        p.cellHeight,
        p.gap ?? 10,
      );
    },
  });
  return grid as Omit<typeof grid, "draw"> & {
    draw: (r: Rect, props: VirtualGridProps<T>) => void;
  };
}

/** Each item joins the shortest column, so reading order follows item order
 * and adding items never moves the earlier ones. */
export function masonryLayout(
  count: number,
  width: number,
  minimum: number,
  heightOf: (index: number, width: number) => number,
  gap: number,
): CollectionLayout {
  const columns = Math.max(1, Math.floor((width + gap) / (minimum + gap)));
  const w = (width - gap * (columns - 1)) / columns;
  const ends = new Array<number>(columns).fill(0);
  const column = new Uint16Array(count),
    tops = new Float64Array(count),
    heights = new Float64Array(count),
    deepest = new Float64Array(count);
  let reach = 0;
  for (let i = 0; i < count; i++) {
    let c = 0;
    for (let n = 1; n < columns; n++) if (ends[n] < ends[c] - 0.5) c = n;
    column[i] = c;
    tops[i] = ends[c];
    heights[i] = heightOf(i, w);
    ends[c] += heights[i] + gap;
    reach = Math.max(reach, tops[i] + heights[i]);
    deepest[i] = reach;
  }
  const rect = (i: number) => ({
    x: column[i] * (w + gap),
    y: tops[i],
    w,
    h: heights[i],
  });
  return {
    height: reach,
    rect,
    range: (top, bottom) => {
      if (!count) return [0, 0];
      let lo = 0,
        hi = count;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (deepest[mid] > top) hi = mid;
        else lo = mid + 1;
      }
      return [lo, Math.min(count, locate(tops, count, bottom) + 1)];
    },
    step: (i, dx, dy) => {
      if (dy) {
        for (let n = i + dy; n >= 0 && n < count; n += dy)
          if (column[n] === column[i]) return n;
        return i;
      }
      // Sideways: the nearest item in the next column, by its middle.
      const target = column[i] + dx,
        middle = tops[i] + heights[i] / 2;
      let best = i,
        distance = Infinity;
      if (target < 0 || target >= columns) return i;
      for (let n = 0; n < count; n++) {
        if (column[n] !== target) continue;
        const d = Math.abs(tops[n] + heights[n] / 2 - middle);
        if (d < distance) {
          distance = d;
          best = n;
        } else if (tops[n] > middle) break;
      }
      return best;
    },
  };
}

export interface MasonryProps<T> extends CollectionProps<T> {
  readonly minColumn: number;
  readonly heightOf: (item: T, index: number, width: number) => number;
  readonly gap?: number;
}
export function createMasonry<T>(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const masonry = createCollection<T>(ui, id, {
    ...options,
    layout: (props, width) => {
      const p = props as MasonryProps<T>;
      return masonryLayout(
        p.items.length,
        width,
        p.minColumn,
        (i, w) => p.heightOf(p.items[i], i, w),
        p.gap ?? 10,
      );
    },
  });
  return masonry as Omit<typeof masonry, "draw"> & {
    draw: (r: Rect, props: MasonryProps<T>) => void;
  };
}
