import type { Rect } from "./layout";

/** Dead-band in UI pixels while at rest: world-following labels stay put while
 * camera settle or idle motion drifts their projected anchor by 1-2 px. Once
 * movement exceeds this threshold, the label releases and follows smoothly on
 * every picture until still for `LABEL_REST_MS`, then holds again. */
export const LABEL_DRIFT_PX = 3;
export const LABEL_REST_MS = 200;
/** Sub-pixel float noise below this does not keep a label in the moving state. */
const STILL_EPS = 0.05;

export interface PointHold {
  hold(
    id: string,
    x: number,
    y: number,
    threshold?: number,
  ): { readonly x: number; readonly y: number };
  prune(keep: ReadonlySet<string>): void;
  clear(): void;
}

interface PointEntry {
  mode: "held" | "moving";
  x: number;
  y: number;
  lastRawX: number;
  lastRawY: number;
  stillSince: number;
  point: { readonly x: number; readonly y: number };
}

export function createPointHold(
  defaultThreshold = LABEL_DRIFT_PX,
  restMs = LABEL_REST_MS,
  clock: () => number = () => performance.now(),
): PointHold {
  const entries = new Map<string, PointEntry>();
  return {
    hold(id, x, y, threshold = defaultThreshold) {
      if (!Number.isFinite(x + y)) {
        entries.delete(id);
        return { x, y };
      }
      const now = clock();
      const prev = entries.get(id);
      if (!prev) {
        const rx = Math.round(x),
          ry = Math.round(y);
        const entry: PointEntry = {
          mode: "held",
          x: rx,
          y: ry,
          lastRawX: x,
          lastRawY: y,
          stillSince: now,
          point: { x: rx, y: ry },
        };
        entries.set(id, entry);
        return entry.point;
      }
      if (prev.mode === "held") {
        if (
          Math.abs(x - prev.x) < threshold &&
          Math.abs(y - prev.y) < threshold
        ) {
          return prev.point;
        }
        // Release: follow smoothly every frame until at rest again.
        const rx = Math.round(x),
          ry = Math.round(y);
        prev.mode = "moving";
        prev.lastRawX = x;
        prev.lastRawY = y;
        prev.stillSince = now;
        if (rx !== prev.x || ry !== prev.y) {
          prev.x = rx;
          prev.y = ry;
          prev.point = { x: rx, y: ry };
        }
        return prev.point;
      }
      // Moving: follow 1:1 on whole pixels, and re-engage hold after restMs of stillness.
      const moved =
        Math.abs(x - prev.lastRawX) > STILL_EPS ||
        Math.abs(y - prev.lastRawY) > STILL_EPS;
      if (moved) {
        prev.lastRawX = x;
        prev.lastRawY = y;
        prev.stillSince = now;
        const rx = Math.round(x),
          ry = Math.round(y);
        if (rx !== prev.x || ry !== prev.y) {
          prev.x = rx;
          prev.y = ry;
          prev.point = { x: rx, y: ry };
        }
      } else if (now - prev.stillSince >= restMs) {
        prev.mode = "held";
      }
      return prev.point;
    },
    prune(keep) {
      for (const id of entries.keys()) if (!keep.has(id)) entries.delete(id);
    },
    clear() {
      entries.clear();
    },
  };
}

export interface AnchorHold {
  hold(
    id: string,
    rect: Rect,
    maxW?: number,
    maxH?: number,
    threshold?: number,
  ): Rect;
  clear(): void;
}

interface AnchorEntry {
  id: string;
  mode: "held" | "moving";
  cx: number;
  cy: number;
  w: number;
  h: number;
  lastRawCx: number;
  lastRawCy: number;
  lastRawW: number;
  lastRawH: number;
  stillSince: number;
  rect: Rect;
}

export function createAnchorHold(
  defaultThreshold = LABEL_DRIFT_PX,
  restMs = LABEL_REST_MS,
  clock: () => number = () => performance.now(),
): AnchorHold {
  let held: AnchorEntry | undefined;
  const makeRect = (cx: number, cy: number, w: number, h: number): Rect => ({
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
  });
  return {
    hold(
      id,
      rect,
      maxW = Infinity,
      maxH = Infinity,
      threshold = defaultThreshold,
    ) {
      const cx = rect.x + rect.w / 2;
      const cy = rect.y + rect.h / 2;
      const w = Math.min(rect.w, maxW);
      const h = Math.min(rect.h, maxH);
      if (!Number.isFinite(cx + cy + w + h)) {
        held = undefined;
        return rect;
      }
      const now = clock();
      if (!held || held.id !== id) {
        const rcx = Math.round(cx),
          rcy = Math.round(cy),
          rw = Math.round(w),
          rh = Math.round(h);
        held = {
          id,
          mode: "held",
          cx: rcx,
          cy: rcy,
          w: rw,
          h: rh,
          lastRawCx: cx,
          lastRawCy: cy,
          lastRawW: w,
          lastRawH: h,
          stillSince: now,
          rect: makeRect(rcx, rcy, rw, rh),
        };
        return held.rect;
      }
      if (held.mode === "held") {
        if (
          Math.abs(cx - held.cx) < threshold &&
          Math.abs(cy - held.cy) < threshold &&
          Math.abs(w - held.w) < threshold &&
          Math.abs(h - held.h) < threshold
        ) {
          return held.rect;
        }
        const rcx = Math.round(cx),
          rcy = Math.round(cy),
          rw = Math.round(w),
          rh = Math.round(h);
        held.mode = "moving";
        held.lastRawCx = cx;
        held.lastRawCy = cy;
        held.lastRawW = w;
        held.lastRawH = h;
        held.stillSince = now;
        if (
          rcx !== held.cx ||
          rcy !== held.cy ||
          rw !== held.w ||
          rh !== held.h
        ) {
          held.cx = rcx;
          held.cy = rcy;
          held.w = rw;
          held.h = rh;
          held.rect = makeRect(rcx, rcy, rw, rh);
        }
        return held.rect;
      }
      const moved =
        Math.abs(cx - held.lastRawCx) > STILL_EPS ||
        Math.abs(cy - held.lastRawCy) > STILL_EPS ||
        Math.abs(w - held.lastRawW) > STILL_EPS ||
        Math.abs(h - held.lastRawH) > STILL_EPS;
      if (moved) {
        held.lastRawCx = cx;
        held.lastRawCy = cy;
        held.lastRawW = w;
        held.lastRawH = h;
        held.stillSince = now;
        const rcx = Math.round(cx),
          rcy = Math.round(cy),
          rw = Math.round(w),
          rh = Math.round(h);
        if (
          rcx !== held.cx ||
          rcy !== held.cy ||
          rw !== held.w ||
          rh !== held.h
        ) {
          held.cx = rcx;
          held.cy = rcy;
          held.w = rw;
          held.h = rh;
          held.rect = makeRect(rcx, rcy, rw, rh);
        }
      } else if (now - held.stillSince >= restMs) {
        held.mode = "held";
      }
      return held.rect;
    },
    clear() {
      held = undefined;
    },
  };
}
