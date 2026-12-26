/**
 * The parts that everything on a screen in the world is made of: wall screens,
 * desks, door signs, guides and boards. Colours, corners, letters and frames come
 * from the theme; nothing here knows one.
 *
 * Title bar `drawStrip`, tile `drawTile`, key `drawButton` of the kit, large
 * number `drawNumber`, bar `ui.bar`, map `drawBriefingMap`, and below: the row of
 * a list or a guide, the line that says how things stand, and the arrow line.
 */
import { drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { uiTheme } from "@sidereal/ui/theme";
import { drawDoubleLine } from "./frame";
import {
  drawArt,
  type ScreenArt,
  type ScreenTone,
  TONE_ICONS,
  toneColor,
} from "./sheet";

export interface ScreenRow {
  readonly label: string;
  /** On a plate of its own: "F6". */
  readonly code?: string;
  /** At the end: "35 m". */
  readonly value?: string;
  readonly art?: ScreenArt;
  /** Which way it is, degrees clockwise from up. */
  readonly arrowDeg?: number;
  readonly tone?: ScreenTone;
  /** Shut or not to be reached now. */
  readonly struck?: boolean;
}
/** A line of a list, a board or a guide. Its letters fill the line, and are never
 * under the limit of the glass; what then has no room is left out from the end. */
export function drawRow(ui: CanvasUI, r: Rect, row: ScreenRow) {
  const c = ui.ctx,
    least = ui.screen?.least ?? 0,
    size = Math.max(least, r.h * 0.62),
    pad = r.h * 0.22,
    tone = row.struck ? "quiet" : row.tone,
    color = toneColor(tone),
    ink = row.struck ? palette.muted : palette.text,
    y = r.y + (r.h - size) / 2;
  let left = r.x,
    right = r.x + r.w;
  if (row.tone) {
    c.fillStyle = color;
    c.fillRect(r.x, r.y + r.h * 0.12, Math.max(2, r.h * 0.12), r.h * 0.76);
    left += r.h * 0.12 + pad;
  }
  const square = (part: number) => ({
    ...{ x: left, y: r.y + (r.h * (1 - part)) / 2 },
    ...{ w: r.h * part, h: r.h * part },
  });
  if (row.arrowDeg !== undefined && !row.struck) {
    drawArrow(ui, square(0.8), row.arrowDeg, color);
    left += r.h * 0.8 + pad;
  } else if (row.struck) {
    drawArt(ui, square(0.74), "close", color);
    left += r.h * 0.74 + pad;
  } else if (row.art) {
    drawArt(ui, square(0.8), row.art, color);
    left += r.h * 0.8 + pad;
  }
  const fits = (text: string | undefined, w = right - left) =>
    !!text && textWidth(ui, text, size) <= w;
  const name = textWidth(ui, row.label, size),
    code = row.code ? textWidth(ui, row.code, size) + pad * 2 : 0;
  if (row.value && fits(row.value, right - left - name - pad * 2 - code)) {
    drawText(ui, row.value, right, y, { size, color, align: "right" });
    right -= textWidth(ui, row.value, size) + pad * 2;
  }
  if (row.code && name + pad + code <= right - left) {
    // Room for the name before the plate behind it.
    const plate = {
      x: right - code,
      y: r.y + r.h * 0.1,
      w: code,
      h: r.h * 0.8,
    };
    c.fillStyle = color;
    c.fillRect(plate.x, plate.y, plate.w, plate.h);
    drawText(ui, row.code, plate.x + pad, y, {
      ...{ size, color: uiTheme.surface.inset },
    });
    right -= code + pad;
  }
  drawText(ui, row.label, left, y, { size, color: ink, width: right - left });
  if (!row.struck) return;
  c.fillStyle = palette.red;
  c.fillRect(
    left,
    r.y + r.h * 0.48,
    Math.min(name, right - left),
    Math.max(2, r.h * 0.07),
  );
}

/** One line across the glass that says how things stand: its shape and its colour
 * mean the same. */
export function drawStateLine(
  ui: CanvasUI,
  r: Rect,
  p: { readonly text: string; readonly tone?: ScreenTone },
) {
  const c = ui.ctx,
    color = toneColor(p.tone),
    size = Math.max(ui.screen?.least ?? 0, r.h * 0.62),
    mark = r.h * 0.66,
    wide = mark + r.h * 0.3 + textWidth(ui, p.text, size),
    x = r.x + Math.max(r.h * 0.2, (r.w - wide) / 2);
  c.fillStyle = color;
  c.fillRect(r.x, r.y, r.w, r.h);
  const ink = uiTheme.surface.inset;
  drawArt(
    ui,
    { x, y: r.y + (r.h - mark) / 2, w: mark, h: mark },
    p.tone ? TONE_ICONS[p.tone] : "info",
    ink,
  );
  drawText(ui, p.text, x + mark + r.h * 0.3, r.y + (r.h - size) / 2, {
    ...{ size, color: ink, width: r.x + r.w - x - mark - r.h * 0.3 },
  });
}

/** A thick arrow, degrees clockwise from up. */
export function drawArrow(
  ui: CanvasUI,
  r: Rect,
  deg: number,
  color: string = palette.text,
) {
  const c = ui.ctx,
    s = Math.min(r.w, r.h) / 2;
  c.save();
  c.translate(r.x + r.w / 2, r.y + r.h / 2);
  c.rotate((deg * Math.PI) / 180);
  c.fillStyle = color;
  c.beginPath();
  for (const [x, y] of [
    ...([
      [0, -1],
      [0.86, -0.1],
      [0.34, -0.1],
      [0.34, 0.92],
    ] as const),
    ...([
      [-0.34, 0.92],
      [-0.34, -0.1],
      [-0.86, -0.1],
    ] as const),
  ])
    c.lineTo(x * s, y * s);
  c.closePath();
  c.fill();
  c.restore();
}
/** Arrow heads in a row, the way to run. `t`: seconds, one step each; a renderer
 * that moves them itself leaves it out. */
export function drawArrowLine(
  ui: CanvasUI,
  r: Rect,
  p: { readonly to: "left" | "right"; readonly t?: number; color?: string },
) {
  const c = ui.ctx,
    n = Math.max(1, Math.floor(r.w / (r.h * 1.1))),
    step = r.w / n,
    lit = p.t === undefined ? undefined : Math.floor(p.t) % 3;
  c.save();
  c.translate(r.x + (p.to === "left" ? r.w : 0), r.y);
  if (p.to === "left") c.scale(-1, 1);
  for (let i = 0; i < n; i++) {
    const x = i * step + (step - r.h * 0.8) / 2;
    c.fillStyle = rgba(
      p.color ?? palette.text,
      lit === undefined || i % 3 === lit ? 1 : 0.4,
    );
    c.beginPath();
    for (const [px, py] of [
      ...([
        [0, 0],
        [0.4, 0],
        [0.8, 0.5],
      ] as const),
      ...([
        [0.4, 1],
        [0, 1],
        [0.4, 0.5],
      ] as const),
    ])
      c.lineTo(x + px * r.h, py * r.h);
    c.closePath();
    c.fill();
  }
  c.restore();
}

/** A large number and its word. */
export function drawNumber(
  ui: CanvasUI,
  r: Rect,
  p: { readonly value: string; readonly word?: string; tone?: ScreenTone },
) {
  const least = ui.screen?.least ?? 0,
    word = p.word ? Math.max(least, r.h * 0.26) : 0;
  let size = Math.max(least, r.h - word * 1.2);
  while (size > least && textWidth(ui, p.value, size) > r.w) size--;
  const y = r.y + (r.h - size - word * 1.2) / 2;
  drawText(ui, p.value, r.x, y, { size, color: toneColor(p.tone), width: r.w });
  if (p.word)
    drawText(ui, p.word, r.x, y + size + word * 0.2, {
      ...{ size: word, color: palette.text, width: r.w },
    });
}

/** The ground and the frame of a sign, in the form of its theme. */
export function drawSignFrame(ui: CanvasUI, r: Rect, color = palette.line) {
  if (ui.screen?.text)
    return drawDoubleLine(
      ui,
      { x: r.x + 2, y: r.y + 2, w: r.w - 4, h: r.h - 4 },
      color,
    );
  ui.panel(r, true);
}
