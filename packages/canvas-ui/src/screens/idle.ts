/** The quiet page of a screen that nobody uses: a name, one large line and a few
 * facts that everybody may read. It is painted when one of them changes. */
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { clampLines, drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { drawEmblem, drawScreenFrame } from "./frame";
import type { IdlePicture } from "./pictures";
import type { ScreenFit } from "./fit";
import type { ScreenLook } from "./themes";

export interface IdlePage {
  readonly title: string;
  readonly icon?: KitIcon;
  /** What one can do here: "Buy and sell". */
  readonly headline: string;
  /** Somebody stands before it. No name and no figures of theirs. */
  readonly busy?: boolean;
  /** A picture that moves slowly. */
  readonly picture?: IdlePicture;
  /** Nobody outside may read it: the page says so and nothing else. */
  readonly closed?: boolean;
  /** Public facts, the most important one first. */
  readonly facts?: readonly {
    readonly label: string;
    readonly value: string;
  }[];
}

/** The picture takes this many steps a second. */
const STEPS = 6;

export function drawIdlePage(
  ui: CanvasUI,
  look: ScreenLook,
  fit: ScreenFit,
  p: IdlePage,
  still = false,
) {
  const step = still ? 0 : Math.floor((performance.now() / 1000) * STEPS),
    t = step / STEPS;
  const r = drawScreenFrame(ui, look, fit, {
    ...{ id: "idle", title: p.title, icon: p.icon },
    ...(t && { t }),
  });
  if (!still) ui.wake((step + 1) * (1000 / STEPS) - performance.now() + 1);
  if (p.closed) return drawClosed(ui, r, p);
  const beside = fit.columns > 1 && r.w > r.h * 1.15,
    gap = beside ? 32 : 16,
    facts = p.facts?.length ? p.facts : undefined,
    // Picture, words, facts: beside one another as far as there is room.
    three = beside && r.w > r.h * 2.2 && !!p.picture && !!facts;
  let words = r,
    list: Rect | undefined;
  if (three) {
    const w = (r.w - gap * 2) / 3;
    p.picture!(ui, { ...r, w }, t);
    words = { ...r, x: r.x + w + gap, w };
    list = { ...r, x: r.x + (w + gap) * 2, w };
  } else if (beside) {
    const w = r.w * 0.5 - gap / 2,
      right = { ...r, x: r.x + w + gap, w };
    words = { ...r, w };
    if (p.picture && facts) {
      p.picture(ui, { ...r, w, h: r.h * 0.52 }, t);
      words = { x: r.x, y: r.y + r.h * 0.54, w, h: r.h * 0.46 };
      list = right;
    } else if (p.picture) p.picture(ui, right, t);
    else if (facts) list = right;
  } else if (p.picture) {
    const h = Math.min(r.h * 0.42, r.w);
    p.picture(ui, { ...r, h }, t);
    words = { ...r, y: r.y + h + gap, h: r.h - h - gap };
  }
  const end = drawWords(ui, look, words, p, fit.low, !p.picture, beside);
  if (facts && !list && r.y + r.h - end > 60)
    list = { ...r, y: end, h: r.y + r.h - end };
  if (facts && list) drawFacts(ui, list, facts, fit.low);
}

/** Emblem, headline and what one may do. Returns where they end. */
function drawWords(
  ui: CanvasUI,
  look: ScreenLook,
  r: Rect,
  p: IdlePage,
  low: boolean,
  emblem: boolean,
  middle: boolean,
) {
  // As large as two lines allow.
  let size = Math.max(22, Math.min(84, r.h * (low ? 0.26 : 0.3), r.w * 0.16));
  while (size > 22 && clampLines(ui, p.headline, r.w, 3, size).lines.length > 2)
    size -= 2;
  const { lines } = clampLines(ui, p.headline, r.w, 2, size),
    note = Math.max(low ? 17 : 21, Math.min(30, size * 0.42)),
    mark = emblem && look.emblem && !low ? Math.min(150, r.h * 0.28) : 0,
    block = mark + (mark ? 20 : 0) + lines.length * size * 1.14 + note + 24;
  let y = middle ? r.y + Math.max(0, (r.h - block) / 2) : r.y;
  if (mark) {
    drawEmblem(
      ui,
      { ...look, band: { ...look.band, ink: palette.blue } },
      { x: r.x, y, w: mark, h: mark },
    );
    y += mark + 20;
  }
  for (const line of lines) {
    drawText(ui, line, r.x, y, { size, color: palette.text, width: r.w });
    y += size * 1.14;
  }
  const color = p.busy ? palette.gold : palette.blue;
  drawIcon(
    ui,
    { x: r.x, y: y + 11, w: note, h: note },
    p.busy ? "user" : "chevron-right",
    { color },
  );
  drawText(
    ui,
    p.busy ? "In use" : "Come closer to use it",
    r.x + note + 9,
    y + 11,
    {
      ...{ size: note, color, width: r.w - note - 9 },
    },
  );
  return y + note + 34;
}

function drawFacts(
  ui: CanvasUI,
  area: Rect,
  facts: NonNullable<IdlePage["facts"]>,
  low: boolean,
) {
  const c = ui.ctx,
    each = Math.min(150, area.h / Math.min(facts.length, low ? 3 : 5)),
    shown = facts.slice(
      0,
      Math.max(1, Math.floor((area.h + 1) / Math.max(46, each))),
    ),
    figure = Math.min(54, each * 0.42, area.w * 0.12),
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

/** A lock and one line: whose screen it is, not what is on it. */
function drawClosed(ui: CanvasUI, r: Rect, p: IdlePage) {
  const mark = Math.min(140, r.h * 0.34, r.w * 0.4),
    size = Math.max(22, Math.min(56, r.w * 0.07)),
    { lines } = clampLines(ui, p.headline, r.w, 2, size),
    block = mark + 24 + lines.length * size * 1.14;
  let y = r.y + Math.max(0, (r.h - block) / 2);
  drawIcon(ui, { x: r.x + (r.w - mark) / 2, y, w: mark, h: mark }, "lock", {
    color: palette.gold,
  });
  y += mark + 24;
  for (const line of lines) {
    drawText(ui, line, r.x + r.w / 2, y, {
      ...{ size, align: "center", width: r.w, color: palette.text },
    });
    y += size * 1.14;
  }
}
