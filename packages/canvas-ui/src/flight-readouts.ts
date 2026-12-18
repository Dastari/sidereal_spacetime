import type { CanvasUI } from "./toolkit";
import type { Rect } from "./layout";

export function outlinedText(
  ui: CanvasUI,
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  maxWidth: number,
  align: "left" | "right" | "center" = "left",
) {
  const c = ui.ctx;
  c.save();
  c.textAlign = align;
  ui.text(text, x, y, size, color, maxWidth, true);
  c.restore();
}
export const meterFraction = (fraction: number) =>
  Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
export function drawSegments(
  ui: CanvasUI,
  r: Rect,
  fraction: number,
  color: string,
) {
  const c = ui.ctx,
    count = Math.max(1, Math.min(24, Math.floor(r.w / 7))),
    level = meterFraction(fraction) * count;
  if (r.w < 3 || r.h < 3) return;
  c.save();
  c.shadowColor = "#010714";
  c.shadowBlur = 3;
  c.fillStyle = "#010919";
  c.fillRect(r.x - 1, r.y - 1, r.w + 2, r.h + 2);
  c.shadowBlur = 0;
  for (let i = 0; i < count; i++) {
    const x = Math.round((i * r.w) / count),
      width = Math.max(1, Math.round(((i + 1) * r.w) / count) - x - 1),
      fill = Math.min(1, level - i);
    c.fillStyle = "#203650";
    c.fillRect(r.x + x, r.y, width, r.h);
    if (fill > 0) {
      c.fillStyle = color;
      c.fillRect(r.x + x, r.y, width * fill, r.h);
      c.fillStyle = "#ffffff9c";
      c.fillRect(r.x + x, r.y, width * fill, 1);
      c.fillStyle = "#06193d45";
      c.fillRect(r.x + x, r.y + r.h - 2, width * fill, 2);
    }
  }
  c.restore();
}
