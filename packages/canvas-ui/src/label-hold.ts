import type { Rect } from "./layout";

/** Dead-band in UI pixels: world-following labels stay put while camera settle
 * or idle motion drifts their projected anchor by 1-2 px, then follow cleanly
 * once movement exceeds this threshold so micro-drift never forces repaints or
 * GPU texture uploads. */
export const LABEL_DRIFT_PX = 3;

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

export function createPointHold(defaultThreshold = LABEL_DRIFT_PX): PointHold {
  const held = new Map<string, { readonly x: number; readonly y: number }>();
  return {
    hold(id, x, y, threshold = defaultThreshold) {
      if (!Number.isFinite(x + y)) {
        held.delete(id);
        return { x, y };
      }
      const prev = held.get(id);
      if (
        prev &&
        Math.abs(x - prev.x) < threshold &&
        Math.abs(y - prev.y) < threshold
      )
        return prev;
      const next = { x: Math.round(x), y: Math.round(y) };
      held.set(id, next);
      return next;
    },
    prune(keep) {
      for (const id of held.keys()) if (!keep.has(id)) held.delete(id);
    },
    clear() {
      held.clear();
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

export function createAnchorHold(
  defaultThreshold = LABEL_DRIFT_PX,
): AnchorHold {
  let heldId = "";
  let held:
    | {
        readonly cx: number;
        readonly cy: number;
        readonly w: number;
        readonly h: number;
        readonly rect: Rect;
      }
    | undefined;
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
        heldId = "";
        held = undefined;
        return rect;
      }
      if (
        held &&
        heldId === id &&
        Math.abs(cx - held.cx) < threshold &&
        Math.abs(cy - held.cy) < threshold &&
        Math.abs(w - held.w) < threshold &&
        Math.abs(h - held.h) < threshold
      )
        return held.rect;
      const rcx = Math.round(cx),
        rcy = Math.round(cy),
        rw = Math.round(w),
        rh = Math.round(h);
      heldId = id;
      held = {
        cx: rcx,
        cy: rcy,
        w: rw,
        h: rh,
        rect: { x: rcx - rw / 2, y: rcy - rh / 2, w: rw, h: rh },
      };
      return held.rect;
    },
    clear() {
      heldId = "";
      held = undefined;
    },
  };
}
