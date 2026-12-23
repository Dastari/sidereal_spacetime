import { drawPlate } from "../kit/display/hud";
import { drawIconButton } from "../kit/display/button";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { drawText, textWidth } from "../kit/display/text";
import { targetSize } from "../kit/data/interaction";
import type { Rect } from "../layout";
import { palette, type CanvasUI } from "../toolkit";

/** Docked developer panel with a heading. Returns the space under it. */
export function drawDeveloperPanel(
  ui: CanvasUI,
  id: string,
  r: Rect,
  p: {
    readonly title: string;
    readonly detail?: string;
    readonly icon?: KitIcon;
    readonly close?: () => void;
  },
): Rect {
  drawPlate(ui, r, { opacity: 0.95 });
  const pad = 14,
    size = targetSize(ui, 30);
  let x = r.x + pad,
    right = r.x + r.w - pad;
  if (p.close) {
    right -= size;
    drawIconButton(
      ui,
      id + "-close",
      "close",
      "Close",
      { x: right, y: r.y + 8, w: size, h: size },
      p.close,
    );
    right -= 6;
  }
  if (p.icon) {
    drawIcon(ui, { x, y: r.y + 13, w: 20, h: 20 }, p.icon, {
      color: palette.gold,
    });
    x += 28;
  }
  const detail = p.detail ? textWidth(ui, p.detail, 12) + 10 : 0;
  drawText(ui, p.title, x, r.y + 14, {
    size: 17,
    face: "title",
    width: right - x - detail,
  });
  if (p.detail)
    drawText(ui, p.detail, right, r.y + 18, {
      size: 12,
      color: palette.muted,
      align: "right",
    });
  const top = Math.max(46, size + 14);
  return {
    x: r.x + pad,
    y: r.y + top,
    w: r.w - pad * 2,
    h: Math.max(0, r.h - top - pad),
  };
}
