/**
 * The parts that everything on a screen in the world is made of: wall screens,
 * desks, door signs, guides and boards. Colours, corners, letters and frames come
 * from the theme; nothing here knows one.
 *
 * Title bar `drawStrip`, tile `drawTile`, key `drawButton` of the kit, large
 * number `drawNumber`, bar `ui.bar`, map `drawBriefingMap`, and below: the row of
 * a list or a guide, the line that says how things stand, and the arrow line.
 */
import { chamfer, drawText, textWidth } from "../kit/display/text";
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
  /** Why it is shut, in place of the cross. */
  readonly struckArt?: ScreenArt;
  /** The place of the arrow stays empty: the line above shows it. */
  readonly indent?: boolean;
  /** The tile of an area or a room, before the name. */
  readonly badge?: ScreenBadge;
  /** More of them, before the value. */
  readonly badges?: readonly ScreenBadge[];
  /** Before those: a stair to "3". */
  readonly link?: { readonly art: ScreenArt; readonly text?: string };
  /** How much of the height the letters fill; 0.62 by itself. */
  readonly letters?: number;
  /** The name becomes smaller before anything after it is left out. */
  readonly keep?: boolean;
}
export interface ScreenBadge {
  readonly color: string;
  readonly text?: string;
  readonly art?: ScreenArt;
  readonly struck?: boolean;
}
/** A letter or a picture on the colour of its area. A text screen knows one colour. */
export function drawBadge(ui: CanvasUI, r: Rect, badge: ScreenBadge) {
  const c = ui.ctx,
    typed = !!ui.screen?.text,
    size = r.h * 0.86;
  c.fillStyle = badge.struck
    ? palette.muted
    : typed
      ? palette.blue
      : badge.color;
  if (typed) c.fillRect(r.x, r.y, r.w, r.h);
  else {
    chamfer(ui, r, r.h * 0.16, 0);
    c.fill();
  }
  const ink = typed ? uiTheme.surface.inset : BADGE_INK;
  if (badge.art) {
    const s = r.h * 0.76;
    drawArt(
      ui,
      ...([
        { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
      ] as const),
      ...([badge.art, ink] as const),
    );
  } else if (badge.text)
    drawText(ui, badge.text, r.x + r.w / 2, r.y + (r.h - size) / 2, {
      ...{ size, color: ink, align: "center", width: r.w * 0.86 },
      least: size * 0.5,
    });
  if (!badge.struck) return;
  c.strokeStyle = palette.red;
  c.lineWidth = r.h * 0.12;
  c.beginPath();
  c.moveTo(r.x, r.y + r.h);
  c.lineTo(r.x + r.w, r.y);
  c.stroke();
}
const BADGE_INK = "#0b0e13";
/** A line of a list, a board or a guide. Its letters fill the line, and are never
 * under the limit of the glass; what then has no room is left out from the end. */
export function drawRow(ui: CanvasUI, r: Rect, row: ScreenRow) {
  const c = ui.ctx,
    least = ui.screen?.least ?? 0,
    size = Math.max(least, r.h * (row.letters ?? 0.62)),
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
    drawArt(
      ...([ui, square(0.74), row.struckArt ?? "close"] as const),
      row.struckArt ? palette.red : color,
    );
    left += r.h * (row.badge ? 0.8 : 0.74) + pad;
  } else if (row.indent) {
    left += r.h * 0.8 + pad;
  } else if (row.art) {
    drawArt(ui, square(0.8), row.art, color);
    left += r.h * 0.8 + pad;
  }
  if (row.badge) {
    drawBadge(ui, square(0.8), row.badge);
    left += r.h * 0.8 + pad;
  }
  const fits = (text: string | undefined, w = right - left) =>
    !!text && textWidth(ui, text, size) <= w;
  const name = textWidth(ui, row.label, size),
    code = row.code ? textWidth(ui, row.code, size) + pad * 2 : 0;
  const small = row.keep ? size * 0.8 : size;
  if (
    row.value &&
    (row.keep || fits(row.value, right - left - name - pad * 2 - code))
  ) {
    drawText(ui, row.value, right, r.y + (r.h - small) / 2, {
      ...{ size: small, color, align: "right" },
    });
    right -= textWidth(ui, row.value, small) + pad * (row.keep ? 1 : 2);
  }
  for (const badge of [...(row.badges ?? [])].reverse()) {
    const s = r.h * 0.68;
    right -= s;
    drawBadge(ui, { x: right, y: r.y + (r.h - s) / 2, w: s, h: s }, badge);
    right -= r.h * 0.1;
  }
  if (row.badges?.length) right -= pad * 0.6;
  if (row.link) {
    const { art, text } = row.link,
      s = r.h * 0.62;
    if (text) {
      drawText(ui, text, right, y, {
        ...{ size, color: palette.muted, align: "right" },
      });
      right -= textWidth(ui, text, size) + pad * 0.5;
    }
    right -= s;
    drawArt(
      ...([ui, { x: right, y: r.y + (r.h - s) / 2, w: s, h: s }] as const),
      ...([art, palette.muted] as const),
    );
    right -= pad;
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
  const long = drawText(ui, row.label, left, y, {
    ...{ size, color: ink, width: right - left },
    ...(row.keep && { least: size * 0.45 }),
  });
  if (!row.struck) return;
  c.fillStyle = palette.red;
  c.fillRect(
    left,
    r.y + r.h * 0.48,
    long,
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
    arrowHead(c, x, 0, r.h);
  }
  c.restore();
}
/** One of those arrows, pointing right. */
export function arrowHead(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  h: number,
) {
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
    c.lineTo(x + px * h, y + py * h);
  c.closePath();
  c.fill();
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
