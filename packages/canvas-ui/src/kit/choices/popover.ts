import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { chamfer, colors } from "./paint";

const MARGIN = 8,
  GAP = 4;
/** Prefer below the anchor, flip above when that has more room, then shrink.
 * An anchor with no useful room on either side gets the full screen height, and so
 * does a rigid panel, whose content cannot shrink or scroll. The panel stays on
 * screen even when its anchor does not, as after a rotation. */
export function placePopover(
  anchor: Rect,
  width: number,
  height: number,
  screenW: number,
  screenH: number,
  rigid = false,
): Rect {
  const w = Math.max(0, Math.min(width, screenW - MARGIN * 2));
  const x = Math.max(MARGIN, Math.min(anchor.x, screenW - MARGIN - w));
  const top = Math.max(MARGIN, anchor.y + anchor.h + GAP),
    bottom = Math.min(screenH - MARGIN, anchor.y - GAP);
  const below = screenH - MARGIN - top,
    above = bottom - MARGIN;
  if (height <= below) return { x, y: top, w, h: height };
  const room = Math.max(above, below);
  if (room < (rigid ? height : Math.min(height, 150))) {
    const h = Math.max(0, Math.min(height, screenH - MARGIN * 2));
    return {
      x,
      y: Math.max(MARGIN, Math.min(top, screenH - MARGIN - h)),
      w,
      h,
    };
  }
  const h = Math.min(height, room);
  return above > below ? { x, y: bottom - h, w, h } : { x, y: top, w, h };
}
const union = (a: Rect, b: Rect): Rect => {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(a.x + a.w, b.x + b.w) - x,
    h: Math.max(a.y + a.h, b.y + b.h) - y,
  };
};

/** Open state for a panel attached to a field. */
export function createPopover(ui: CanvasUI, id: string) {
  let open = false,
    painted = 0;
  return {
    /** Call once per paint of the owner. An owner that was hidden for a paint
     * (a closed window, another tab) does not reopen its panel on return. */
    isOpen() {
      if (open && ui.paintMetrics().repaints > painted + 1) open = false;
      painted = ui.paintMetrics().repaints;
      return open;
    },
    /** Open but perhaps not painted yet. For keys that arrive between paints. */
    pending: () => open,
    show() {
      open = true;
      painted = ui.paintMetrics().repaints;
      ui.invalidate();
    },
    hide() {
      open = false;
      ui.invalidate();
    },
    draw(
      anchor: Rect,
      size: { w: number; h: number; rigid?: boolean },
      o: {
        initialFocus?: string;
        /** The field itself is redrawn inside the panel, for typing in place. */
        field?: boolean;
        draw: (r: Rect) => void;
        onDismiss?: () => void;
      },
    ) {
      const r = placePopover(
        anchor,
        size.w,
        size.h,
        ui.width,
        ui.height,
        size.rigid,
      );
      ui.overlay({
        id: id + "-popover",
        rect: o.field ? union(anchor, r) : r,
        initialFocus: o.initialFocus,
        dismiss: () => {
          open = false;
          o.onDismiss?.();
        },
        draw: () => {
          // Panels are translucent. Text underneath must not show through a list.
          chamfer(ui.ctx, r);
          ui.ctx.fillStyle = colors.background;
          ui.ctx.fill();
          ui.panel(r, true);
          o.draw(r);
        },
      });
      return r;
    },
  };
}
