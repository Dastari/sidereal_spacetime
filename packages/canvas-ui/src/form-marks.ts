/** Bars and list marks in the form a theme asks for. The game's own form is
 * drawn by the parts themselves. */
import { uiTheme, type MarkForm } from "@sidereal/ui/theme";
import { outlinePath } from "./component-state";
import type { Rect } from "./layout";

const alpha = (hex: string, value: number) =>
  hex.slice(0, 7) +
  Math.round(value * 255)
    .toString(16)
    .padStart(2, "0");

/** A measured value: the track, and the part of it that is reached. */
export function drawFormedBar(
  c: CanvasRenderingContext2D,
  r: Rect,
  fraction: number,
  color: string,
  segments?: number,
) {
  const { bar } = uiTheme.frame,
    f = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0)),
    { x, y, w, h } = r;
  /** The whole track in this form. The value is the same path, cut off. */
  const shape = () => {
    c.beginPath();
    if (bar === "round") return c.roundRect(x, y, w, h, h / 2);
    if (bar === "thin") return c.rect(x, y + h * 0.35, w, h * 0.3);
    if (bar === "hatch" || bar === "solid" || bar === "plain")
      return c.rect(x, y, w, h);
    const gap = bar === "ticks" ? Math.max(2, h * 0.24) : Math.max(2, h * 0.2),
      aim = bar === "ticks" ? gap * 2 : h * (bar === "slant" ? 1.3 : 0.8) + gap,
      n = Math.max(2, segments ?? Math.round((w + gap) / Math.max(4, aim))),
      step = (w + gap) / n,
      lean = bar === "slant" ? Math.min(h * 0.6, step * 0.5) : 0;
    for (let i = 0; i < n; i++) {
      const left = x + i * step,
        right = left + step - gap;
      if (!lean) c.rect(left, y, step - gap, h);
      else {
        // The ends stay upright, so that the bar keeps its length.
        c.moveTo(left + (i ? lean : 0), y);
        c.lineTo(right + (i < n - 1 ? lean : 0), y);
        c.lineTo(right, y + h);
        c.lineTo(left, y + h);
        c.closePath();
      }
    }
  };
  c.save();
  shape();
  c.fillStyle = alpha(color, 0.2);
  c.fill();
  if (bar === "hatch" || bar === "solid") {
    c.strokeStyle = alpha(color, 0.7);
    c.lineWidth = 1;
    c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }
  if (f > 0) {
    c.beginPath();
    c.rect(x, y, w * f, h);
    c.clip();
    c.fillStyle = color;
    if (bar === "hatch") {
      c.beginPath();
      const step = Math.max(5, h * 0.55);
      for (let q = x - h; q < x + w * f; q += step) {
        c.moveTo(q, y + h);
        c.lineTo(q + h, y);
        c.lineTo(q + h + step * 0.55, y);
        c.lineTo(q + step * 0.55, y + h);
        c.closePath();
      }
      c.fill();
    } else {
      shape();
      c.fill();
    }
  }
  c.restore();
  if (bar === "thin") {
    // A stone on a thread.
    const k = h * 0.62,
      at = x + Math.max(k, Math.min(w - k, w * f)),
      mid = y + h / 2;
    c.fillStyle = color;
    c.beginPath();
    c.moveTo(at, mid - k);
    c.lineTo(at + k, mid);
    c.lineTo(at, mid + k);
    c.lineTo(at - k, mid);
    c.closePath();
    c.fill();
  }
}

/** What marks the chosen one of a list. */
export function drawChosenMark(
  c: CanvasRenderingContext2D,
  r: Rect,
  mark: MarkForm,
  tone: string,
  cut: number,
) {
  const { x, y, w, h } = r,
    mid = y + h / 2;
  c.fillStyle = c.strokeStyle = tone;
  c.beginPath();
  switch (mark) {
    case "edge":
      c.rect(x, y + 1, 5, h - 2);
      break;
    case "line":
      c.rect(x + cut + 2, y + h - 4, w - (cut + 2) * 2, 4);
      break;
    case "arrow":
      c.moveTo(x - 1, mid - 8);
      c.lineTo(x + 8, mid);
      c.lineTo(x - 1, mid + 8);
      c.closePath();
      break;
    case "gem":
      for (const at of [x + 1, x + w - 1]) {
        c.moveTo(at, mid - 6);
        c.lineTo(at + 6, mid);
        c.lineTo(at, mid + 6);
        c.lineTo(at - 6, mid);
        c.closePath();
      }
      break;
    case "double":
      outlinePath(c, x + 4, y + 4, w - 8, h - 8, Math.max(0, cut - 2));
      c.lineWidth = 1;
      c.stroke();
      return;
    case "brackets":
      return;
  }
  c.fill();
}
