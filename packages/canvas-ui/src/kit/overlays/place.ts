import { type Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { panelFrameGeometry, uiTheme } from "@sidereal/ui/theme";
import { framed } from "../../later-builds";
import { alpha, clamp, colors } from "./parts";

export type PopupSide = "top" | "bottom" | "left" | "right";
export type PopupAlign = "start" | "centre" | "end";
export interface PopupPlacement {
  readonly side?: PopupSide;
  readonly align?: PopupAlign;
  /** Space between the anchor and the popup, including the arrow. */
  readonly gap?: number;
  readonly margin?: number;
}
export interface PlacedPopup {
  readonly rect: Rect;
  readonly side: PopupSide;
  /** Arrow tip, on the edge facing the anchor. */
  readonly arrow: { readonly x: number; readonly y: number };
}

const opposite: Record<PopupSide, PopupSide> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

/** Put a popup beside its anchor. It flips to the side with room, slides along
 * the anchor to stay inside `bounds`, and shrinks only when nothing fits. */
export function placePopup(
  anchor: Rect,
  size: { readonly w: number; readonly h: number },
  bounds: Rect,
  options: PopupPlacement = {},
): PlacedPopup {
  const { side: wanted = "bottom", align = "centre", gap = 9 } = options;
  const margin = options.margin ?? 8;
  const left = bounds.x + margin,
    top = bounds.y + margin,
    right = bounds.x + bounds.w - margin,
    bottom = bounds.y + bounds.h - margin;
  const w = Math.min(size.w, Math.max(1, right - left)),
    h = Math.min(size.h, Math.max(1, bottom - top));
  const room: Record<PopupSide, number> = {
    top: anchor.y - gap - top - h,
    bottom: bottom - (anchor.y + anchor.h + gap) - h,
    left: anchor.x - gap - left - w,
    right: right - (anchor.x + anchor.w + gap) - w,
  };
  const order: PopupSide[] = [
    wanted,
    opposite[wanted],
    ...(["bottom", "top", "right", "left"] as const),
  ];
  const side =
    order.find((s) => room[s] >= 0) ??
    // Nothing fits: take whichever side overlaps the anchor least.
    order.reduce((best, s) => (room[s] > room[best] ? s : best));
  const vertical = side === "top" || side === "bottom";
  const along = (start: number, length: number, own: number) =>
    align === "start"
      ? start
      : align === "end"
        ? start + length - own
        : start + (length - own) / 2;
  const x = vertical
    ? along(anchor.x, anchor.w, w)
    : side === "left"
      ? anchor.x - gap - w
      : anchor.x + anchor.w + gap;
  const y = vertical
    ? side === "top"
      ? anchor.y - gap - h
      : anchor.y + anchor.h + gap
    : along(anchor.y, anchor.h, h);
  const rect = {
    x: Math.round(clamp(x, left, right - w)),
    y: Math.round(clamp(y, top, bottom - h)),
    w,
    h,
  };
  const point = (start: number, length: number, from: number, own: number) =>
    clamp(start + length / 2, from + 16, from + own - 16);
  return {
    rect,
    side,
    arrow: vertical
      ? {
          x: point(anchor.x, anchor.w, rect.x, w),
          y: side === "top" ? rect.y + h : rect.y,
        }
      : {
          x: side === "left" ? rect.x + w : rect.x,
          y: point(anchor.y, anchor.h, rect.y, h),
        },
  };
}

function popupOutline(ui: CanvasUI, r: Rect) {
  const c = ui.ctx;
  c.beginPath();
  // The same shape as the ground of the panel.
  if (uiTheme.panel.head) return c.rect(r.x, r.y, r.w, r.h);
  for (const [i, [x, y]] of panelFrameGeometry(r.w, r.h).outline.entries())
    c[i ? "lineTo" : "moveTo"](r.x + x, r.y + y);
  c.closePath();
}

/** A panel that stands clear of whatever it covers, with an optional arrow. */
export function popupPanel(
  ui: CanvasUI,
  rect: Rect,
  options: { placed?: PlacedPopup; tone?: string } = {},
) {
  const c = ui.ctx;
  c.save();
  c.fillStyle = colors.background;
  // Always dark: on a light page too, a shadow of the ground would be a glow.
  c.shadowColor = alpha("#02091b", 0.9);
  c.shadowBlur = 22;
  c.shadowOffsetY = 6;
  c.fillRect(rect.x + 6, rect.y + 6, rect.w - 12, rect.h - 12);
  c.restore();
  ui.panel(rect, true, options.tone);
  if (!framed()) {
    // It lies on a ground of its own colour: a thin edge, and a strip that says its tone.
    c.save();
    popupOutline(ui, rect);
    c.strokeStyle = alpha(colors.border, 0.7);
    c.lineWidth = 1;
    c.stroke();
    c.clip();
    c.fillStyle = options.tone ?? colors.primary;
    c.fillRect(rect.x, rect.y, rect.w, 3);
    c.restore();
  }
  const placed = options.placed;
  if (!placed) return;
  const { x, y } = placed.arrow;
  const d = 7;
  const out = {
    top: [0, 1],
    bottom: [0, -1],
    left: [1, 0],
    right: [-1, 0],
  }[placed.side];
  c.save();
  c.beginPath();
  // Start just inside the edge so the arrow covers the border it interrupts.
  c.moveTo(x - out[1] * d - out[0] * 1.5, y - out[0] * d - out[1] * 1.5);
  c.lineTo(x + out[0] * d, y + out[1] * d);
  c.lineTo(x + out[1] * d - out[0] * 1.5, y + out[0] * d - out[1] * 1.5);
  c.fillStyle = uiTheme.panel.window || colors.panel;
  c.fill();
  c.strokeStyle = alpha(options.tone ?? colors.primary, 0.85);
  c.lineWidth = 1;
  c.stroke();
  c.restore();
}

/** Short slide away from the anchor for a popup's entrance. */
export const popupMotion = (side: PopupSide) =>
  ({ from: opposite[side], distance: 8 }) as const;
