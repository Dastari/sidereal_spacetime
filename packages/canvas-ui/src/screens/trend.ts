/** A small graph of a value over the last minutes. It shows what was read while the page
 * stood on the glass: nothing is made up for the time before. */
import { uiTheme } from "@sidereal/ui/theme";
import { drawText } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette } from "../toolkit";
import { toneOn } from "./parts";
import type { ScreenTone } from "./sheet";

export interface ScreenTrend {
  /** Oldest first; 1 is all there is, more is too much. */
  readonly values: readonly number[];
  /** Of how many values: the graph fills from the right. */
  readonly most: number;
  readonly label: string;
}
const TONE = (value: number): ScreenTone | "none" =>
  value > 1 ? "danger" : value > 0.9 ? "warning" : "none";
export const TREND_LEAST = 58;

const EVERY_MS = 4000;
/** A page with a graph asks to be painted again after so long. */
export const TREND_WAKE_MS = EVERY_MS + 50;
/** Keeps a value every few seconds, while somebody reads it. */
export function createTrend(everyMs = EVERY_MS, most = 30) {
  let last = -Infinity;
  const values: number[] = [];
  return (value: number, nowMs = performance.now()): ScreenTrend => {
    // After a pause the old ones would stand beside the new as if nothing was between.
    if (nowMs - last > everyMs * 3) values.length = 0;
    if (nowMs - last >= everyMs) {
      last = nowMs;
      values.push(Math.round(value * 50) / 50);
      if (values.length > most) values.shift();
    }
    const minutes = Math.round((everyMs * most) / 60000);
    return { values: [...values], most, label: `Last ${minutes} min` };
  };
}

export function drawTrend(ui: CanvasUI, r: Rect, p: ScreenTrend) {
  const c = ui.ctx,
    ground = uiTheme.surface.panel,
    h = r.h - 22,
    // A little over the line of all there is, so that too much is seen.
    unit = h / Math.max(1.15, ...p.values),
    pitch = r.w / p.most,
    line = r.y + h - unit;
  c.fillStyle = palette.line;
  c.globalAlpha *= 0.6;
  c.fillRect(r.x, line, r.w, 1.5);
  c.globalAlpha /= 0.6;
  c.fillRect(r.x, r.y + h, r.w, 1.5);
  p.values.forEach((value, i) => {
    const high = Math.max(2, value * unit);
    c.fillStyle = toneOn(TONE(value), ground, 3);
    c.fillRect(
      r.x + (p.most - p.values.length + i) * pitch,
      r.y + h - high,
      Math.max(1, pitch - 1.5),
      high,
    );
  });
  drawText(ui, p.label, r.x, r.y + h + 6, { size: 16, color: palette.muted });
}
