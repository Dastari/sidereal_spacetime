import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type Trace = {
  label: string;
  color: string;
  points: readonly { x: number; y: number }[];
};
export function traceCeiling(series: readonly Trace[]) {
  let peak = 0;
  for (const { points } of series)
    for (const { y } of points)
      if (Number.isFinite(y)) peak = Math.max(peak, y);
  if (!peak) return 1;
  const step = 10 ** Math.floor(Math.log10(peak));
  return (Math.ceil((peak / step) * 2) * step) / 2;
}

/** Explicit x domain keeps an incomplete history right-aligned and shows gaps after suspension. */
export function drawTraces(
  ui: CanvasUI,
  r: Rect,
  series: readonly Trace[],
  domain: {
    start: number;
    end: number;
    unit: string;
    gap?: number;
    ceiling?: number;
  },
) {
  if (r.w < 85 || r.h < 34 || domain.end <= domain.start) return;
  const c = ui.ctx,
    max = domain.ceiling ?? traceCeiling(series);
  const legend = r.h >= 79 ? 20 : 0;
  const l = r.x + 39,
    t = r.y + legend + 4,
    w = r.w - 46,
    h = r.h - legend - 24;
  c.save();
  c.lineWidth = 1;
  if (legend)
    series.forEach(({ label, color }, i) => {
      const x = r.x + (i * r.w) / series.length;
      c.fillStyle = color;
      c.fillRect(x, r.y + 5, 11, 3);
      ui.text(label, x + 16, r.y, 12, palette.text, r.w / series.length - 19);
    });
  c.fillStyle = palette.well;
  c.fillRect(l, t, w, h);
  c.strokeStyle = "#174368";
  c.beginPath();
  for (let i = 0; i <= 4; i++) {
    const y = t + (i * h) / 4;
    c.moveTo(l, y);
    c.lineTo(l + w, y);
  }
  for (let i = 0; i <= 8; i++) {
    const x = l + (i * w) / 8;
    c.moveTo(x, t);
    c.lineTo(x, t + h);
  }
  c.stroke();
  const label = (n: number) => (n === 0 ? "0" : String(+n.toPrecision(3)));
  ui.text(label(max), r.x, t - 3, 11, palette.muted, 38);
  if (h >= 21) ui.text(domain.unit, r.x, t + h - 10, 11, palette.muted, 38);
  ui.text(label(domain.start) + " s", l, t + h + 4, 11, palette.muted, w / 2);
  c.textAlign = "right";
  ui.text(
    domain.end === 0 ? "Now" : label(domain.end) + " s",
    l + w,
    t + h + 4,
    11,
    palette.muted,
    w / 2,
  );
  c.beginPath();
  c.rect(l - 2, t - 2, w + 4, h + 4);
  c.clip();
  for (const { points, color } of series) {
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.lineJoin = "round";
    c.beginPath();
    let last: number | undefined,
      px = 0,
      py = 0;
    for (const { x, y } of points) {
      if (!Number.isFinite(x + y)) {
        last = undefined;
        continue;
      }
      px = l + (w * (x - domain.start)) / (domain.end - domain.start);
      py = t + h * (1 - y / max);
      if (last === undefined || x - last > (domain.gap ?? Infinity))
        c.moveTo(px, py);
      else c.lineTo(px, py);
      last = x;
    }
    c.stroke();
    if (last !== undefined) {
      c.fillStyle = color;
      c.fillRect(px - 2, py - 2, 4, 4);
    }
  }
  c.restore();
}

export function drawMetrics(
  ui: CanvasUI,
  r: Rect,
  rows: readonly (readonly [string, string, string?])[],
) {
  const h = Math.min(38, r.h / rows.length),
    size = Math.min(17, Math.max(11, h * 0.64));
  const c = ui.ctx;
  c.save();
  rows.forEach(([key, value, color], i) => {
    const y = r.y + i * h;
    c.fillStyle = i % 2 ? "#09214275" : "#020d2380";
    c.fillRect(r.x, y, r.w, h - 1);
    c.textAlign = "left";
    ui.text(
      key,
      r.x + 8,
      y + (h - size) / 2,
      size,
      palette.muted,
      r.w * 0.58 - 10,
    );
    c.textAlign = "right";
    ui.text(
      value,
      r.x + r.w - 8,
      y + (h - size) / 2,
      size,
      color ?? palette.text,
      r.w * 0.42 - 6,
    );
  });
  c.restore();
}
