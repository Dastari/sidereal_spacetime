/**
 * The larger parts of a page on a glass: a list with one action in a row, orders side by
 * side, a block that says from afar how something stands, amounts, and the answer after
 * a deal. Every theme dresses them; nothing here knows one. What stands in them is a
 * fact of the game, never decoration that looks like one.
 */
import { uiTheme } from "@sidereal/ui/theme";
import { firstReadable, mix, readable } from "@sidereal/ui/theme-builds";
import { shapePath } from "../control-builds";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { clampLines, drawText, nameText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette, rgba } from "../toolkit";
import { drawArt, type ScreenArt, type ScreenTone, toneColor } from "./sheet";

const LETTER = 16,
  LARGE = 20;
const VIVID = {
    ...{ good: "#5fe0a4", warning: "#ffd26d", danger: "#ff7185" },
    ...{ quiet: "#a9b4c8", none: "#7cc4f2" },
  },
  DEEP = {
    ...{ good: "#0a6b36", warning: "#8a4a00", danger: "#a8102a" },
    ...{ quiet: "#4b5566", none: "#124b86" },
  };
/** What a tone looks like on this ground: that of the theme, or the bright or the deep
 * one where nobody could read that. */
export const toneOn = (
  tone: ScreenTone | "none" | undefined,
  ground: string,
  least = 4.5,
) => {
  const key = tone ?? "none";
  return firstReadable(
    [toneColor(tone === "none" ? undefined : tone), VIVID[key], DEEP[key]],
    ground,
    least,
  );
};

/** A switch in the form of the theme: filled with the knob on the right, or an empty
 * track with the knob on the left. */
export function drawSwitch(
  ui: CanvasUI,
  r: Rect,
  on: boolean,
  ink: string,
  ground: string,
) {
  const c = ui.ctx,
    shape = uiTheme.shape.row,
    { corner } = uiTheme.frame,
    round = shape === "pill" || (shape === "frame" && corner === "round"),
    // A leaning theme has a leaning switch, all others a plain one.
    form = round ? "pill" : corner === "slant" ? "slant" : ("cut" as const),
    knob = { ...r, w: r.w * 0.46 };
  c.save();
  shapePath(c, r, form, on ? 0 : 1);
  c.fillStyle = c.strokeStyle = ink;
  c.lineWidth = 2;
  if (on) c.fill();
  else c.stroke();
  c.fillStyle = on ? ground : ink;
  if (on) knob.x = r.x + r.w - knob.w;
  shapePath(c, knob, form, on ? 3 : 4);
  c.fill();
  c.restore();
}

/** How something stands, readable from the other end of a room: a whole block when it
 * is done, one that fills while it works, stripes while it waits. */
export function drawStateBlock(
  ui: CanvasUI,
  r: Rect,
  p: {
    readonly word: string;
    /** `none` is the colour that the theme leads with. */
    readonly tone?: ScreenTone | "none";
    readonly icon?: KitIcon;
    /** 0..1 while it works. */
    readonly share?: number;
    /** Nothing happens now. */
    readonly waiting?: boolean;
  },
) {
  const c = ui.ctx,
    panel = uiTheme.surface.panel,
    color = toneOn(p.tone, panel, 3),
    whole = p.share === undefined && !p.waiting,
    dim = mix(panel, color, 0.24);
  c.save();
  shapePath(c, r, uiTheme.shape.row);
  c.fillStyle = whole ? color : dim;
  c.fill();
  c.clip();
  // Stripes at its edge, in place of a sign and clear of the word.
  const edge = p.waiting ? 18 : 0;
  if (edge) {
    c.save();
    c.beginPath();
    c.rect(r.x, r.y, edge, r.h);
    c.clip();
    c.strokeStyle = color;
    c.lineWidth = 5;
    c.beginPath();
    for (let y = r.y; y < r.y + r.h + edge * 2; y += 13) {
      c.moveTo(r.x - 2, y + 2);
      c.lineTo(r.x + edge + 2, y - edge - 2);
    }
    c.stroke();
    c.restore();
  }
  const done = r.w * Math.max(0, Math.min(1, p.share ?? 0));
  if (done) {
    c.fillStyle = color;
    c.fillRect(r.x, r.y, done, r.h);
  }
  const least = ui.screen?.least ?? 0,
    mark = p.icon && whole ? Math.min(r.h * 0.6, 34) : 0,
    lead = mark && mark + 8;
  let size = Math.max(least, r.h * 0.56);
  while (size > least && textWidth(ui, p.word, size) + lead > r.w - edge - 14)
    size--;
  const wide = textWidth(ui, p.word, size) + lead,
    x = r.x + edge + Math.max(7, (r.w - edge - wide) / 2);
  const write = (ground: string) => {
    const ink = readable(whole || ground === color ? panel : color, ground);
    if (mark)
      drawArt(
        ui,
        { x, y: r.y + (r.h - mark) / 2, w: mark, h: mark },
        p.icon!,
        ink,
      );
    drawText(ui, p.word, x + lead, r.y + (r.h - size) / 2, {
      ...{ size, color: ink, width: r.x + r.w - x - lead - 4 },
    });
  };
  write(whole ? color : dim);
  if (done) {
    // The letters turn round where the work has reached them.
    c.beginPath();
    c.rect(r.x, r.y, done, r.h);
    c.clip();
    c.fillStyle = color;
    c.fillRect(r.x, r.y, done, r.h);
    write(color);
  }
  c.restore();
}

/** The bar over a part of a page. */
export function drawSection(ui: CanvasUI, r: Rect, word: string, end?: string) {
  const c = ui.ctx,
    ground = mix(uiTheme.surface.panel, palette.line, 0.42),
    ink = readable(palette.text, ground),
    y = r.y + (r.h - LETTER) / 2,
    side = end ? textWidth(ui, end, LETTER) + 10 : 0;
  c.fillStyle = ground;
  c.fillRect(r.x, r.y, r.w - side, r.h);
  drawText(ui, word, r.x + 7, y, {
    ...{ size: LETTER, color: ink, width: r.w - side - 12 },
  });
  if (end)
    drawText(ui, end, r.x + r.w, y, {
      ...{ size: LETTER, align: "right" },
      color: readable(palette.muted, uiTheme.surface.panel),
    });
}

export interface ScreenAction {
  readonly id: string;
  readonly label: string;
  readonly run?: () => void;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** The one thing to do now. */
  readonly main?: boolean;
  /** Opens out of the button in place of `run`. */
  readonly menu?: readonly {
    readonly id: string;
    readonly label: string;
    /** What it takes and what it costs. */
    readonly cells?: readonly string[];
    readonly run: () => void;
  }[];
}
export interface ScreenTable {
  readonly columns: readonly {
    readonly label: string;
    /** Shares of the width. */
    readonly part: number;
    readonly end?: boolean;
  }[];
  readonly rows: readonly {
    readonly id: string;
    readonly cells: readonly string[];
    readonly tone?: ScreenTone;
    readonly chosen?: boolean;
    readonly action?: ScreenAction;
    readonly run?: () => void;
  }[];
  /** The row whose menu is open. */
  readonly open?: string;
  readonly toggle?: (id: string | undefined) => void;
}
const HEAD = 26,
  LEAST_ROW = 46;
export const tableRows = (h: number, table: ScreenTable) =>
  Math.max(1, Math.min(table.rows.length, Math.floor((h - HEAD) / LEAST_ROW)));
/** A list with heads over its columns and at most one action in a row. */
export function drawTable(ui: CanvasUI, r: Rect, table: ScreenTable, page = 0) {
  const { columns, open } = table,
    each = tableRows(r.h, table),
    rows = table.rows.slice(page * each, (page + 1) * each),
    acts = table.rows.some((row) => row.action),
    side = acts ? 128 : 0,
    all = columns.reduce((n, { part }) => n + part, 0),
    room = r.w - side - 24,
    c = ui.ctx,
    // A short list has roomier rows, up to a point.
    ROW = Math.min(54, (r.h - HEAD) / Math.max(rows.length, open ? 4 : 1));
  let left = r.x + 14;
  const places = columns.map(({ part }) => {
    const w = (room * part) / all,
      at = { x: left, w: w - 10 };
    left += w;
    return at;
  });
  const write = (
    text: string,
    i: number,
    y: number,
    size: number,
    color: string,
  ) => {
    const { x, w } = places[i]!,
      end = columns[i]!.end;
    drawText(ui, text, end ? x + w : x, y, {
      ...{ size, color, width: w, align: end ? "right" : "left" },
    });
  };
  columns.forEach(({ label }, i) =>
    write(
      label,
      i,
      r.y + 3,
      LETTER,
      readable(palette.muted, uiTheme.surface.panel),
    ),
  );
  c.fillStyle = palette.text;
  c.fillRect(r.x, r.y + HEAD - 3, r.w, 2);
  let menu: (() => void) | undefined;
  rows.forEach((row, n) => {
    const box = { x: r.x, y: r.y + HEAD - 1 + n * ROW, w: r.w, h: ROW - 2 },
      { action } = row,
      id = "row-" + row.id,
      act = "act-" + row.id,
      chosen = row.chosen || open === row.id;
    ui.button(id, row.cells[0]!, box, row.run ?? (() => {}), {
      part: "row",
      variant: "secondary",
      selected: chosen,
      hovered: ui.hover === act,
      description: row.cells.filter(Boolean).join(", "),
      content: ({ style }) =>
        row.cells.forEach((cell, i) => {
          const color =
              row.tone && i === 1 ? toneOn(row.tone, style.ground) : style.text,
            { w } = places[i]!,
            large = !i && textWidth(ui, cell, 18) <= w,
            size = large ? 18 : LETTER,
            // A long name takes two lines, it is never cut.
            lines =
              textWidth(ui, cell, size) <= w
                ? [cell]
                : clampLines(ui, cell, w, 2, size, "label").lines;
          lines.forEach((line, n) =>
            write(
              line,
              i,
              box.y + (box.h - lines.length * size) / 2 + n * size,
              ...([size, color] as const),
            ),
          );
        }),
    });
    if (!row.run) ui.hits.at(-1)!.skipTab = true;
    if (!action) return;
    const key = {
      ...{ x: box.x + box.w - side + 4, y: box.y + 6 },
      ...{ w: side - 12, h: box.h - 12 },
    };
    drawButton(
      ui,
      act,
      action.label,
      key,
      () =>
        action.menu
          ? table.toggle?.(open === row.id ? undefined : row.id)
          : action.run?.(),
      {
        ...{ part: "action", fontSize: LETTER, selected: open === row.id },
        ...{ disabled: action.disabled, pending: action.pending },
        trailingIcon: action.menu
          ? open === row.id
            ? "chevron-up"
            : "chevron-down"
          : undefined,
        description: `${action.label}, ${row.cells[0]}`,
      },
    );
    if (action.menu && open === row.id)
      menu = () => drawMenu(ui, r, key, action.menu!);
  });
  menu?.();
}
/** Grows out of its button, over the rows below or above it. */
function drawMenu(
  ui: CanvasUI,
  r: Rect,
  from: Rect,
  items: NonNullable<ScreenAction["menu"]>,
) {
  const h = 42,
    w = Math.min(r.w * 0.68, 330),
    high = items.length * (h + 2),
    below = from.y + from.h + 6,
    x = r.x + r.w - w,
    y = below + high <= r.y + r.h + 6 ? below : from.y - 6 - high,
    c = ui.ctx;
  c.fillStyle = uiTheme.surface.panel;
  c.fillRect(x - 4, y - 4, w + 8, high + 6);
  items.forEach((item, i) => {
    const box = { x, y: y + i * (h + 2), w, h };
    ui.button("menu-" + item.id, item.label, box, item.run, {
      ...{ part: "action", variant: "secondary" },
      description: [item.label, ...(item.cells ?? [])].join(", "),
      content: ({ style }) => {
        const top = box.y + (h - LETTER) / 2,
          cells = item.cells ?? [];
        drawText(ui, item.label, x + 12, top, {
          ...{ size: LETTER, color: style.text, width: w * 0.46 },
        });
        cells.forEach((cell, n) => {
          const last = n === cells.length - 1;
          drawText(ui, cell, last ? x + w - 12 : x + w * 0.52, top, {
            size: LETTER,
            color: style.text,
            align: last ? "right" : "left",
          });
        });
      },
    });
  });
}

export interface ScreenCard {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  /** At the end of its bar, as the grade of a material. */
  readonly mark?: string;
  readonly art?: ScreenArt;
  readonly facts?: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly state: Parameters<typeof drawStateBlock>[2];
  readonly action?: ScreenAction;
}
/** Orders side by side: what it is, two facts, how it stands, what one can do. */
export const cardColumns = (w: number, n: number) =>
  Math.max(1, Math.min(n, 3, Math.floor((w + 10) / 150)));
export function drawCards(
  ui: CanvasUI,
  r: Rect,
  cards: readonly ScreenCard[],
  page = 0,
) {
  const n = cardColumns(r.w, cards.length),
    w = (r.w - 10 * (n - 1)) / n;
  cards.slice(page * n, (page + 1) * n).forEach((card, i) => {
    const box = { x: r.x + i * (w + 10), y: r.y, w, h: r.h },
      x = box.x + 8,
      wide = w - 16,
      key = card.action ? 38 : 0,
      high = Math.min(58, Math.max(40, box.h * 0.26)),
      block = {
        ...{ x, w: wide, h: high },
        y: box.y + box.h - 8 - key - (key ? 6 : 0) - high,
      };
    ui.panel(box);
    drawSection(ui, { x, y: box.y + 8, w: wide, h: 24 }, card.label, card.mark);
    const lines = clampLines(
        ui,
        nameText(card.name),
        wide,
        2,
        18,
        "label",
      ).lines,
      facts = card.facts ?? [],
      words = lines.length * 20,
      top = box.y + 38,
      foot = block.y - 6 - facts.length * 20;
    if (card.art && foot - top - words > 26)
      drawArt(
        ui,
        { x, y: top, w: wide, h: foot - top - words - 4 },
        card.art,
        palette.text,
      );
    lines.forEach((line, k) =>
      drawText(ui, line, x, foot - words + k * 20, {
        ...{ size: 18, name: true, color: palette.text, width: wide },
      }),
    );
    facts.forEach(({ label, value }, k) => {
      const y = foot + k * 20 + 2,
        end = textWidth(ui, value, LETTER);
      drawText(ui, label, x, y, {
        ...{ size: LETTER, color: palette.muted, width: wide - end - 6 },
      });
      drawText(ui, value, x + wide, y, {
        ...{ size: LETTER, color: palette.text, align: "right" },
      });
    });
    drawStateBlock(ui, block, card.state);
    const { action } = card;
    if (!action) return;
    drawButton(
      ui,
      "act-" + card.id,
      action.label,
      { x, y: box.y + box.h - 8 - key, w: wide, h: key },
      action.run ?? (() => {}),
      {
        ...{ disabled: action.disabled, pending: action.pending },
        // Only what is finished leads on.
        variant: action.main ? "primary" : "secondary",
        fontSize: 18,
        description: `${action.label}, ${card.name}`,
      },
    );
  });
}

export interface ScreenAmount {
  readonly value: number;
  readonly most: number;
  readonly unit?: string;
  readonly change: (next: number) => void;
  readonly pending?: boolean;
}
/** Less and more in single steps and in tens, with the number between them. */
export function drawAmount(ui: CanvasUI, r: Rect, p: ScreenAmount) {
  const tens = p.most > 10 && r.w >= 250,
    steps = tens ? [-10, -1, 1, 10] : [-1, 1],
    w = Math.min(48, (r.w - 44) / steps.length - 4),
    half = steps.length / 2;
  steps.forEach((by, i) => {
    const next = Math.max(1, Math.min(p.most, p.value + by)),
      x =
        i < half
          ? r.x + i * (w + 4)
          : r.x + r.w - (steps.length - i) * (w + 4) + 4;
    drawButton(
      ui,
      `amount${by}`,
      by === -1 ? "−" : by === 1 ? "+" : by < 0 ? `−${-by}` : `+${by}`,
      { x, y: r.y, w, h: r.h },
      () => p.change(next),
      {
        ...{ part: "action", fontSize: LARGE },
        disabled: p.pending || next === p.value,
        description: `${by < 0 ? "Less" : "More"} by ${Math.abs(by)}`,
      },
    );
  });
  const edge = half * (w + 4),
    room = r.w - edge * 2;
  drawText(ui, String(p.value), r.x + r.w / 2, r.y + (r.h - 30) / 2, {
    ...{ size: 30, color: palette.text, align: "center", width: room },
  });
}

/** After a deal: one word made of blocks, and what was paid under it. */
export function drawAnswer(
  ui: CanvasUI,
  r: Rect,
  p: {
    readonly word: string;
    readonly tone?: ScreenTone;
    readonly lines: readonly string[];
    readonly total?: { readonly label: string; readonly value: string };
  },
) {
  const c = ui.ctx,
    color = toneOn(p.tone, uiTheme.surface.panel),
    high = Math.min(74, r.h * 0.36),
    text = p.word.toUpperCase();
  let size = high * 0.72;
  while (size > LARGE && textWidth(ui, text, size, "title") > r.w - 28) size--;
  // Letters in lines, as on a wall of lamps.
  c.save();
  c.beginPath();
  for (let y = r.y; y < r.y + high; y += 5) c.rect(r.x, y, r.w, 3.9);
  c.clip();
  drawText(ui, text, r.x + r.w / 2, r.y + (high - size) / 2, {
    ...{ size, color, face: "title", align: "center", width: r.w - 20 },
  });
  c.restore();
  c.fillStyle = color;
  c.fillRect(r.x, r.y + high - 3, r.w, 3);
  let y = r.y + high + 12;
  for (const line of p.lines)
    for (const part of clampLines(ui, line, r.w, 2, LETTER, "label").lines) {
      drawText(ui, part, r.x, y, { size: LETTER, width: r.w });
      y += LETTER + 5;
    }
  if (!p.total) return;
  c.fillStyle = palette.line;
  c.fillRect(r.x, y + 4, r.w, 1.5);
  drawText(ui, p.total.label, r.x, y + 14, {
    size: LETTER,
    color: palette.muted,
  });
  drawText(ui, p.total.value, r.x + r.w, y + 11, {
    ...{ size: LARGE, align: "right" },
  });
}
