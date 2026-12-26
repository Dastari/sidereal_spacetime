import { alpha } from "./kit/overlays/parts";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

type Point = readonly [number, number];

/** A hull from above with its bow to the right, as large as fits. */
export function drawHullOutline(
  ui: CanvasUI,
  r: Rect,
  outline: readonly Point[],
  color: string = palette.gold,
) {
  if (outline.length < 3) return;
  const xs = outline.map(([x]) => x),
    ys = outline.map(([, y]) => y),
    [x0, x1] = [Math.min(...xs), Math.max(...xs)],
    [y0, y1] = [Math.min(...ys), Math.max(...ys)],
    k = Math.min(r.w / (x1 - x0), r.h / (y1 - y0)),
    left = r.x + (r.w - (x1 - x0) * k) / 2,
    top = r.y + (r.h - (y1 - y0) * k) / 2,
    c = ui.ctx;
  c.save();
  c.beginPath();
  outline.forEach(([x, y], i) => {
    const [px, py] = [left + (x - x0) * k, top + (y1 - y) * k];
    if (i) c.lineTo(px, py);
    else c.moveTo(px, py);
  });
  c.closePath();
  c.fillStyle = alpha(color, 0.18);
  c.fill();
  c.strokeStyle = color;
  c.lineWidth = r.h > 80 ? 2 : 1.25;
  c.lineJoin = "round";
  c.stroke();
  c.restore();
}
