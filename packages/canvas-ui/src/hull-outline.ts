import { alpha } from "./kit/overlays/parts";
import { requestIcon } from "./inventory";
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

/** A ship from above as it looks in the game. */
export interface ShipPicture {
  /** A file, bow to the right, which loads when it is first drawn. */
  readonly src?: string;
  /** Or one that is drawn already: a square with the bow at the top, filled by the longer side. */
  readonly chart?: HTMLCanvasElement;
  readonly lengthM: number;
  readonly beamM: number;
}
/** Draws it in the middle of the box, so many pixels to a metre. False: it is not there (yet). */
export function drawShipPicture(
  ui: CanvasUI,
  r: Rect,
  { src, chart, lengthM, beamM }: ShipPicture,
  k: number,
  faint = false,
): boolean {
  const image = src ? requestIcon(ui, src) : undefined;
  if (!chart && !(image?.complete && image.naturalWidth)) return false;
  const c = ui.ctx,
    w = lengthM * k,
    h = beamM * k;
  c.save();
  if (faint) c.globalAlpha *= 0.55;
  c.imageSmoothingQuality = "high";
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  if (chart) {
    c.rotate(Math.PI / 2);
    const side = Math.max(w, h);
    c.drawImage(chart, -side / 2, -side / 2, side, side);
  } else c.drawImage(image!, -w / 2, -h / 2, w, h);
  c.restore();
  return true;
}
