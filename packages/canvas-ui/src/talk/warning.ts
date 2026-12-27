import { drawPlate } from "../kit/display/hud";
import { drawIcon } from "../kit/display/icon";
import { drawText, clampLines } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";

/** What somebody shouts at the player, with the time they give (#879). The server decides both. */
export interface WarningView {
  readonly who: string;
  readonly text: string;
  readonly tone: "calm" | "warning" | "danger";
  /** Left of `ofMs` until they act. Without it the line only stands there. */
  readonly leftMs?: number;
  readonly ofMs?: number;
}
export const WARNING_H = 64;
const COLOR = {
  calm: palette.green,
  warning: palette.gold,
  danger: palette.red,
} as const;
/** Changes when the picture has to: the ring moves in steps of a tenth of a second. */
export const warningRevision = (w: WarningView | undefined) =>
  w ? `${w.tone}${w.text}${Math.ceil((w.leftMs ?? 0) / 100)}` : "";

/** In the middle of the window, within the free part `w` from `x`. Nothing where that is too narrow. */
export function warningRect(
  ui: { width: number },
  x = 12,
  free = ui.width - 24,
): Rect | undefined {
  const w = Math.min(470, ui.width - 24, free);
  if (w < Math.min(300, ui.width - 24)) return;
  return {
    x: Math.round(Math.max(x, Math.min((ui.width - w) / 2, x + free - w))),
    ...{ y: 0, w, h: WARNING_H },
  };
}
export function drawWarning(ui: CanvasUI, r: Rect, w: WarningView) {
  const c = ui.ctx,
    color = COLOR[w.tone],
    timed = w.leftMs !== undefined && !!w.ofMs,
    ring = { x: r.x + 36, y: r.y + r.h / 2, r: 21 };
  drawPlate(ui, r, { accent: color, passive: true });
  c.save();
  c.lineWidth = 4;
  c.strokeStyle = rgba(color, 0.25);
  c.beginPath();
  c.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
  c.stroke();
  if (timed) {
    const part = Math.max(0, Math.min(1, w.leftMs! / w.ofMs!));
    c.strokeStyle = color;
    c.beginPath();
    c.arc(
      ring.x,
      ring.y,
      ring.r,
      -Math.PI / 2,
      -Math.PI / 2 + part * Math.PI * 2,
    );
    c.stroke();
  }
  c.restore();
  if (timed)
    drawText(ui, String(Math.ceil(w.leftMs! / 1000)), ring.x, ring.y - 11, {
      size: 22,
      align: "center",
      color,
    });
  else
    drawIcon(
      ui,
      { x: ring.x - 12, y: ring.y - 12, w: 24, h: 24 },
      w.tone === "calm" ? "check" : "warning",
      { color },
    );
  const x = r.x + 72,
    width = r.w - 88,
    fit = (size: number) => clampLines(ui, w.text, width, 2, size, "label");
  let size = 17,
    { lines } = fit(size);
  if (lines.length > 1) ({ lines } = fit((size = 15)));
  const two = lines.length > 1;
  drawText(ui, w.who, x, r.y + (two ? 7 : 13), {
    name: true,
    size: 14,
    color,
    width,
  });
  lines.forEach((line, i) =>
    drawText(ui, line, x, r.y + (two ? 24 : 33) + i * 18, { size, width }),
  );
}
