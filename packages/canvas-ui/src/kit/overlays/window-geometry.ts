/** Window placement maths: snap zones, tiling, resizing and saved positions. Pure,
 * so the manager, the dock and the tests share one definition. */
import type { Rect } from "../../layout";

const T = 1 / 3;
/** Parts of the workspace a window can fill, as fractions. */
export const SNAP_ZONES = {
  "left-half": [0, 0, 0.5, 1],
  "right-half": [0.5, 0, 0.5, 1],
  "left-third": [0, 0, T, 1],
  "centre-third": [T, 0, T, 1],
  "right-third": [2 * T, 0, T, 1],
  "left-two-thirds": [0, 0, 2 * T, 1],
  "right-two-thirds": [T, 0, 2 * T, 1],
  "top-left": [0, 0, 0.5, 0.5],
  "top-right": [0.5, 0, 0.5, 0.5],
  "bottom-left": [0, 0.5, 0.5, 0.5],
  "bottom-right": [0.5, 0.5, 0.5, 0.5],
  full: [0, 0, 1, 1],
} as const;
export type SnapZone = keyof typeof SNAP_ZONES;
export const snapZoneLabels: Record<SnapZone, string> = {
  "left-half": "Left half",
  "right-half": "Right half",
  "left-third": "Left third",
  "centre-third": "Centre third",
  "right-third": "Right third",
  "left-two-thirds": "Left two thirds",
  "right-two-thirds": "Right two thirds",
  "top-left": "Top left quarter",
  "top-right": "Top right quarter",
  "bottom-left": "Bottom left quarter",
  "bottom-right": "Bottom right quarter",
  full: "Whole workspace",
};
/** Arrangements offered while a window is dragged and in its layout menu. */
export const SNAP_LAYOUTS: readonly (readonly SnapZone[])[] = [
  ["left-half", "right-half"],
  ["left-two-thirds", "right-third"],
  ["left-third", "centre-third", "right-third"],
  ["top-left", "top-right", "bottom-left", "bottom-right"],
];
export const WINDOW_GAP = 8;

/** Pixels of a zone. Windows keep one gap between each other and the edges. */
export function zoneRect(zone: SnapZone, b: Rect, gap = WINDOW_GAP): Rect {
  const [fx, fy, fw, fh] = SNAP_ZONES[zone];
  const w = b.w - gap,
    h = b.h - gap;
  return {
    x: Math.round(b.x + gap + fx * w),
    y: Math.round(b.y + gap + fy * h),
    w: Math.max(1, Math.round(fw * w - gap)),
    h: Math.max(1, Math.round(fh * h - gap)),
  };
}

/** Dragging to a side fills half, to a corner a quarter, to the top everything. */
export function edgeZone(
  b: Rect,
  x: number,
  y: number,
  reach = 14,
): SnapZone | undefined {
  const left = x <= b.x + reach,
    right = x >= b.x + b.w - reach;
  if (left || right) {
    const side = left ? "left" : "right";
    if (y <= b.y + b.h * 0.22) return `top-${side}`;
    if (y >= b.y + b.h * 0.78) return `bottom-${side}`;
    return `${side}-half`;
  }
  return y <= b.y + reach ? "full" : undefined;
}

/** Keep the whole window inside the workspace, shrinking it only when it must. */
export function fitRect(r: Rect, b: Rect, gap = WINDOW_GAP): Rect {
  const w = Math.min(r.w, Math.max(1, b.w - gap * 2)),
    h = Math.min(r.h, Math.max(1, b.h - gap * 2));
  return {
    w,
    h,
    x: Math.max(b.x + gap, Math.min(r.x, b.x + b.w - gap - w)),
    y: Math.max(b.y + gap, Math.min(r.y, b.y + b.h - gap - h)),
  };
}

export type WindowEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
/** Move one or two edges. The opposite edges never move, also at the limits. */
export function resizeRect(
  r: Rect,
  edge: WindowEdge,
  dx: number,
  dy: number,
  minimum: { readonly w: number; readonly h: number },
  b: Rect,
  gap = WINDOW_GAP,
): Rect {
  let { x, y, w, h } = r;
  const right = x + w,
    bottom = y + h;
  const span = (v: number, low: number, high: number) =>
    Math.max(Math.min(low, high), Math.min(v, high));
  if (edge.includes("e")) w = span(w + dx, minimum.w, b.x + b.w - gap - x);
  if (edge.includes("s")) h = span(h + dy, minimum.h, b.y + b.h - gap - y);
  if (edge.includes("w")) {
    w = span(w - dx, minimum.w, right - b.x - gap);
    x = right - w;
  }
  if (edge.includes("n")) {
    h = span(h - dy, minimum.h, bottom - b.y - gap);
    y = bottom - h;
  }
  return { x, y, w, h };
}

/** Successive windows step down and right so every title stays visible. */
export function cascadeRect(
  size: { readonly w: number; readonly h: number },
  b: Rect,
  index: number,
  gap = WINDOW_GAP,
): Rect {
  const step = 34;
  const w = Math.min(size.w, b.w - gap * 2),
    h = Math.min(size.h, b.h - gap * 2);
  const down = Math.max(1, Math.floor((b.h - gap * 2 - h) / step) + 1);
  const n = index % Math.max(3, Math.min(8, down));
  return fitRect(
    { x: b.x + gap + 16 + n * step, y: b.y + gap + 8 + n * step, w, h },
    b,
    gap,
  );
}

export type WindowArrangement = "columns" | "rows" | "grid" | "focus";
/** Rectangles that share the workspace between `count` windows. "focus" gives the
 * first one the larger part. */
export function tileRects(
  count: number,
  b: Rect,
  arrangement: WindowArrangement = "grid",
  gap = WINDOW_GAP,
): Rect[] {
  if (count < 1) return [];
  const area = {
    x: b.x + gap,
    y: b.y + gap,
    w: b.w - gap * 2,
    h: b.h - gap * 2,
  };
  const divide = (r: Rect, n: number, across: boolean): Rect[] => {
    const size = ((across ? r.w : r.h) - gap * (n - 1)) / n;
    return Array.from({ length: n }, (_, i) =>
      across
        ? { ...r, x: Math.round(r.x + i * (size + gap)), w: Math.round(size) }
        : { ...r, y: Math.round(r.y + i * (size + gap)), h: Math.round(size) },
    );
  };
  if (arrangement === "columns") return divide(area, count, true);
  if (arrangement === "rows") return divide(area, count, false);
  if (arrangement === "focus" && count > 1) {
    const w = Math.round((area.w - gap) * 0.62);
    return [
      { ...area, w },
      ...divide(
        { ...area, x: area.x + w + gap, w: area.w - w - gap },
        count - 1,
        false,
      ),
    ];
  }
  // Wider rows first, so the last row has no empty cell.
  const rows = Math.max(1, Math.round(Math.sqrt((count * area.h) / area.w)));
  return divide(area, Math.min(rows, count), false).flatMap((row, i, all) => {
    const n = Math.floor(count / all.length) + (i < count % all.length ? 1 : 0);
    return divide(row, n, true);
  });
}

export interface SavedPlacement {
  readonly rect: Rect;
  readonly zone?: SnapZone;
}
/** Read back a stored placement, ignoring anything malformed. */
export function parsePlacement(value: unknown): SavedPlacement | undefined {
  const v = value as { rect?: Partial<Rect>; zone?: unknown } | null;
  const r = v?.rect;
  if (!r || ![r.x, r.y, r.w, r.h].every((n) => Number.isFinite(n)))
    return undefined;
  if (r.w! < 40 || r.h! < 40) return undefined;
  return {
    rect: { x: r.x!, y: r.y!, w: r.w!, h: r.h! },
    zone:
      typeof v.zone === "string" && Object.hasOwn(SNAP_ZONES, v.zone)
        ? (v.zone as SnapZone)
        : undefined,
  };
}
export interface PlacementStore {
  read: (id: string) => SavedPlacement | undefined;
  write: (id: string, placement: SavedPlacement) => void;
}
/** Remember placements under one key of a browser storage. Private windows and
 * full storage only lose the memory, never the window. */
export function createPlacementStore(
  storage: Pick<Storage, "getItem" | "setItem"> | undefined,
  key: string,
): PlacementStore {
  let all: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(key) ?? "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      all = { ...parsed };
  } catch {
    // Start without remembered positions.
  }
  return {
    read: (id) =>
      Object.hasOwn(all, id) ? parsePlacement(all[id]) : undefined,
    write(id, placement) {
      all = { ...all, [id]: placement };
      try {
        storage?.setItem(key, JSON.stringify(all));
      } catch {
        // The position still holds until the page closes.
      }
    },
  };
}
