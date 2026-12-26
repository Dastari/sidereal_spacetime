/** The quiet page of a screen that nobody uses: a name, one large line and a few
 * facts that everybody may read. It is painted when one of them changes. */
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { clampLines, drawText, textWidth } from "../kit/display/text";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { drawEmblem, drawScreenFrame } from "./frame";
import type { ScreenFit } from "./fit";
import type { ScreenLook } from "./themes";

export interface IdlePage {
  readonly title: string;
  readonly icon?: KitIcon;
  /** What one can do here: "Buy and sell". */
  readonly headline: string;
  /** Somebody stands before it. No name and no figures of theirs. */
  readonly busy?: boolean;
  /** Public facts, the most important one first. */
  readonly facts?: readonly {
    readonly label: string;
    readonly value: string;
  }[];
}

export function drawIdlePage(
  ui: CanvasUI,
  look: ScreenLook,
  fit: ScreenFit,
  p: IdlePage,
) {
  const r = drawScreenFrame(ui, look, fit, {
    id: "idle",
    title: p.title,
    icon: p.icon,
  });
  const c = ui.ctx,
    beside = fit.columns > 1 && r.w > r.h * 1.15,
    left = beside && p.facts?.length ? r.w * 0.52 : r.w,
    largest = Math.min(72, r.h * (fit.low ? 0.24 : 0.14), left * 0.13);
  // As large as two lines allow.
  let size = Math.max(22, largest);
  while (
    size > 22 &&
    clampLines(ui, p.headline, left, 3, size).lines.length > 2
  )
    size -= 2;
  const { lines } = clampLines(ui, p.headline, left, 2, size);
  const mark = look.emblem && !fit.low ? Math.min(120, r.h * 0.24) : 0;
  const block = mark + (mark ? 20 : 0) + lines.length * size * 1.14 + 44;
  let y = beside ? r.y + Math.max(0, (r.h - block) / 2) : r.y + 12;
  if (mark) {
    drawEmblem(
      ui,
      { ...look, band: { ...look.band, ink: palette.blue } },
      { x: r.x, y, w: mark, h: mark },
    );
    y += mark + 20;
  }
  for (const line of lines) {
    drawText(ui, line, r.x, y, { size, color: palette.text, width: left });
    y += size * 1.14;
  }
  const say = p.busy ? "In use" : "Come closer to use it",
    note = fit.low ? 17 : 21;
  drawIcon(
    ui,
    { x: r.x, y: y + 11, w: note, h: note },
    p.busy ? "user" : "chevron-right",
    { color: p.busy ? palette.gold : palette.blue },
  );
  drawText(ui, say, r.x + note + 9, y + 11, {
    size: note,
    color: p.busy ? palette.gold : palette.blue,
  });
  y += note + 34;
  if (!p.facts?.length) return;
  const area = beside
    ? { x: r.x + left + 28, y: r.y, w: r.w - left - 28, h: r.h }
    : { ...r, y, h: r.y + r.h - y };
  const each = Math.min(
      110,
      area.h / Math.min(p.facts.length, fit.low ? 3 : 5),
    ),
    shown = p.facts.slice(
      0,
      Math.max(1, Math.floor(area.h / Math.max(46, each))),
    ),
    figure = Math.min(38, each * 0.42),
    word = Math.max(15, figure * 0.52);
  shown.forEach(({ label, value }, i) => {
    const top =
      area.y + i * each + Math.max(0, (area.h - shown.length * each) / 2);
    c.fillStyle = rgba(palette.line, 0.4);
    if (i) c.fillRect(area.x, top, area.w, 1);
    const wide = textWidth(ui, value, figure);
    drawText(ui, value, area.x + area.w, top + (each - figure) / 2, {
      ...{ size: figure, align: "right", color: palette.blue },
    });
    drawText(ui, label, area.x, top + (each - word) / 2, {
      ...{ size: word, color: palette.muted, width: area.w - wide - 18 },
    });
  });
}
