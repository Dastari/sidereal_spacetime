import type { Rect } from "./layout";

/** Dead-band in UI pixels while at rest: world-following labels stay put while
 * camera settle or idle motion drifts their projected anchor by 1-2 px. Once
 * movement exceeds this threshold, the label releases and follows smoothly on
 * every picture until still for `LABEL_REST_MS`, then holds again. */
export const LABEL_DRIFT_PX = 3;
export const LABEL_REST_MS = 200;
/** Sub-pixel float noise below this does not keep a label in the moving state. */
const STILL_EPS = 0.05;

export interface PointHoldOptions {
  /** Dead-band in UI pixels while at rest. Default `LABEL_DRIFT_PX`. */
  readonly threshold?: number;
  /** True while the view/camera itself moved on this frame: bypasses the rest
   * dead-band immediately and keeps the point unlocked while motion continues. */
  readonly moving?: boolean;
  /** Grid size while moving: `0` keeps exact fractional coordinates, a positive
   * value snaps to multiples of `step` (default `1` = whole UI pixels). */
  readonly step?: number;
  /** Crisp grid size when locking back at rest (default `1` = whole UI pixels). */
  readonly restStep?: number;
}

export interface PointHold {
  hold(
    id: string,
    x: number,
    y: number,
    options?: number | PointHoldOptions,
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
  settleX: number;
  settleY: number;
  stillSince: number;
  point: { readonly x: number; readonly y: number };
}

const snapTo = (value: number, step: number) =>
  step > 0 ? Math.round(value / step) * step : value;

export function createPointHold(
  defaultThreshold = LABEL_DRIFT_PX,
  restMs = LABEL_REST_MS,
  clock: () => number = () => performance.now(),
): PointHold {
  const entries = new Map<string, PointEntry>();
  return {
    hold(id, x, y, options) {
      if (!Number.isFinite(x + y)) {
        entries.delete(id);
        return { x, y };
      }
      const threshold =
        typeof options === "number"
          ? options
          : (options?.threshold ?? defaultThreshold);
      const viewMoving = typeof options === "object" && !!options.moving;
      const moveStep = typeof options === "object" ? (options.step ?? 1) : 1;
      const restStep =
        typeof options === "object" ? (options.restStep ?? 1) : 1;
      const now = clock();
      const prev = entries.get(id);
      if (!prev) {
        const initialStep = viewMoving ? moveStep : restStep;
        const rx = snapTo(x, initialStep),
          ry = snapTo(y, initialStep);
        const entry: PointEntry = {
          mode: viewMoving ? "moving" : "held",
          x: rx,
          y: ry,
          lastRawX: x,
          lastRawY: y,
          settleX: x,
          settleY: y,
          stillSince: now,
          point: { x: rx, y: ry },
        };
        entries.set(id, entry);
        return entry.point;
      }
      if (prev.mode === "held") {
        if (
          !viewMoving &&
          Math.abs(x - prev.x) < threshold &&
          Math.abs(y - prev.y) < threshold
        ) {
          return prev.point;
        }
        // Release: follow smoothly every frame until at rest again.
        const rx = snapTo(x, moveStep),
          ry = snapTo(y, moveStep);
        prev.mode = "moving";
        prev.lastRawX = x;
        prev.lastRawY = y;
        prev.settleX = x;
        prev.settleY = y;
        prev.stillSince = now;
        if (rx !== prev.x || ry !== prev.y) {
          prev.x = rx;
          prev.y = ry;
          prev.point = { x: rx, y: ry };
        }
        return prev.point;
      }
      // Moving: follow 1:1 until view stops and target stays within the rest dead-band for restMs.
      const moved =
        Math.abs(x - prev.lastRawX) > STILL_EPS ||
        Math.abs(y - prev.lastRawY) > STILL_EPS;
      const travelled =
        Math.abs(x - prev.settleX) >= threshold ||
        Math.abs(y - prev.settleY) >= threshold;
      if (viewMoving || travelled) {
        prev.settleX = x;
        prev.settleY = y;
        prev.stillSince = now;
      }
      if (!viewMoving && !travelled && now - prev.stillSince >= restMs) {
        prev.mode = "held";
        const rx = snapTo(x, restStep),
          ry = snapTo(y, restStep);
        prev.lastRawX = x;
        prev.lastRawY = y;
        if (rx !== prev.x || ry !== prev.y) {
          prev.x = rx;
          prev.y = ry;
          prev.point = { x: rx, y: ry };
        }
        return prev.point;
      }
      if (viewMoving || moved) {
        prev.lastRawX = x;
        prev.lastRawY = y;
        const rx = snapTo(x, moveStep),
          ry = snapTo(y, moveStep);
        if (rx !== prev.x || ry !== prev.y) {
          prev.x = rx;
          prev.y = ry;
          prev.point = { x: rx, y: ry };
        }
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
