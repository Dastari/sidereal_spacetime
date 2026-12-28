/**
 * The larger parts of a page on a glass: a list with one action in a row, orders side by
 * side, a block that says from afar how something stands, amounts, and the answer after
 * a deal. Every theme dresses them; nothing here knows one. What stands in them is a
 * fact of the game, never decoration that looks like one.
 */
import { partPaint, uiTheme } from "@sidereal/ui/theme";
import {
  contrast,
  firstReadable,
  mix,
  readable,
} from "@sidereal/ui/theme-builds";
import { shapePath } from "../control-builds";
import { isPressed, pushControl } from "../kit/data/interaction";
import { drawButton } from "../kit/display/button";
import type { KitIcon } from "../kit/display/icon";
import { clampLines, drawText, nameText, textWidth } from "../kit/display/text";
import { shapeRoom } from "../later-builds";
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
    // The word keeps clear of a slope at its end.
    room = shapeRoom(r, uiTheme.shape.row).w,
    working = p.share !== undefined && !p.waiting,
    ink = readable(panel, color);
  // What is not done yet is as dark as the word on it allows: the word has one colour
  // on both sides of the edge.
  let dim = mix(panel, color, 0.24);
  for (let t = 0.3; working && contrast(ink, dim) < 3.4 && t < 1; t += 0.04)
    dim = mix(panel, color, t);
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
  while (size > least && textWidth(ui, p.word, size) + lead > room - edge - 14)
    size--;
  const wide = textWidth(ui, p.word, size) + lead,
    x = r.x + edge + Math.max(7, (room - edge - wide) / 2);
  const paint = whole || working ? ink : readable(color, dim);
  if (mark)
    drawArt(
      ui,
      { x, y: r.y + (r.h - mark) / 2, w: mark, h: mark },
      ...([p.icon!, paint] as const),
    );
  drawText(ui, p.word, x + lead, r.y + (r.h - size) / 2, {
    ...{ size, color: paint, width: r.x + r.w - x - lead - 4 },
  });
  c.restore();
}

/** The bar over a part of a page. */
export function drawSection(ui: CanvasUI, r: Rect, word: string, end?: string) {
  const c = ui.ctx,
    ground =
      partPaint.action?.rest || mix(uiTheme.surface.panel, palette.line, 0.42),
    ink = firstReadable(
      [palette.text, partPaint.action?.ink ?? palette.text],
      ground,
    ),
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
  LEAST_ROW = 46,
  LOW_ROW = 36,
  SMALL_GAP = " · ";
/** The least width that a name needs on two lines. */
const twoLines = (ui: CanvasUI, name: string) => {
  const words = name.split(" ");
  return Math.min(
    ...words.map((_, i) =>
      Math.max(
        textWidth(ui, words.slice(0, i).join(" "), LETTER),
        textWidth(ui, words.slice(i).join(" "), LETTER),
      ),
    ),
  );
};
/** The least widths of its columns: a name may break between its words, all others
 * stay on one line. */
const needsOf = (ui: CanvasUI, { columns, rows }: ScreenTable) =>
  columns.map(({ label }, i) =>
    Math.max(
      textWidth(ui, label, LETTER),
      ...rows.map(({ cells }) =>
        i ? textWidth(ui, cells[i] ?? "", LETTER) : twoLines(ui, cells[0]!),
      ),
    ),
  );
/** The least width of a list without actions that keeps its columns. */
export const tableNeed = (ui: CanvasUI, table: ScreenTable) =>
  needsOf(ui, table).reduce((n, w) => n + w + 12, 25 + slopeOf("row"));
/** What the leaning end of a control takes from its words. */
const slopeOf = (part: "row" | "action", h = 46) =>
  200 - shapeRoom({ x: 0, y: 0, w: 200, h }, uiTheme.shape[part]).w;
interface TableFit {
  readonly places: readonly { x: number; w: number }[];
  /** Room for the action of a row. */
  readonly side: number;
  /** Rows of a page, and how low one may be. */
  readonly each: number;
  readonly least: number;
  readonly head: number;
  readonly stacked?: {
    readonly w: number;
    /** All others on one line. */
    readonly one: boolean;
    readonly lines: number;
    readonly names: number;
    /** Room for the action under the words. */
    readonly below: number;
  };
}
/** How a list lies on this glass: columns under their heads; without heads where it is
 * low; and where it is narrow the first cell over all the others. */
export function tableFit(ui: CanvasUI, r: Rect, table: ScreenTable): TableFit {
  const { columns, rows } = table,
    room = r.w - 24,
    acts = rows.flatMap(({ action }) => action ?? []),
    keyed =
      acts.length &&
      Math.max(...acts.map((a) => textWidth(ui, a.label, LETTER))) +
        (acts.some((a) => a.menu) ? 76 : 40),
    needs = needsOf(ui, table),
    need = needs.reduce((n, w) => n + w + 12, 0),
    side = !acts.length
      ? 0
      : need + Math.max(128, keyed) <= room
        ? Math.max(128, keyed)
        : keyed,
    stacked =
      columns.length > 1 && need + side + (side ? 0 : slopeOf("row")) > room,
    all = columns.reduce((n, { part }) => n + part, 0),
    // Clear of the slope that a row may end in.
    slope = side ? 0 : slopeOf("row"),
    free = room - side - slope,
    shares = columns.map(({ part }) => (free * part) / all),
    wide = shares.every((w, i) => w >= needs[i]! + 10)
      ? shares
      : needs.map((w, i) => w + 12 + ((free - need) * columns[i]!.part) / all);
  let left = r.x + 14;
  const places = wide.map((w) => {
    const at = { x: left, w: w - 10 };
    left += w;
    return at;
  });
  if (stacked) {
    const lay = (w: number, below: number) => {
      const width = (text: string, size: number) => textWidth(ui, text, size);
      const one = rows.every(
          ({ cells }) => width(cells.slice(1).join(SMALL_GAP), LETTER) <= w,
        ),
        lines = one ? 1 : columns.length - 1,
        names = rows.some(({ cells }) => width(cells[0]!, 18) > w) ? 2 : 1,
        least = 14 + names * 18 + lines * 18 + below,
        each = Math.max(1, Math.min(rows.length, Math.floor(r.h / least)));
      return {
        ...{ places, side, each, least, head: 0 },
        stacked: { w, one, lines, names, below },
        whole: rows.every(({ cells }) =>
          cells.every((cell, i) =>
            i
              ? width(cell, LETTER) <= w
              : Math.min(width(cell, 18), twoLines(ui, cell)) <= w,
          ),
        ),
      };
    };
    const beside = lay(free - 6, 0);
    // Where the words have no room beside the key, it stands under them.
    return beside.whole || !side ? beside : lay(room - 6, 42);
  }
  const count = (head: number, least: number) =>
      Math.max(1, Math.min(rows.length, Math.floor((r.h - head) / least))),
    low =
      r.h < 130 ||
      (count(HEAD, LEAST_ROW) < rows.length &&
        count(0, LOW_ROW) === rows.length);
  return low
    ? { places, side, each: count(0, LOW_ROW), least: LOW_ROW, head: 0 }
    : {
        places,
        side,
        each: count(HEAD, LEAST_ROW),
        least: LEAST_ROW,
        head: HEAD,
      };
}
/** A list with heads over its columns and at most one action in a row. */
export function drawTable(ui: CanvasUI, r: Rect, table: ScreenTable, page = 0) {
  const { columns, open } = table,
    { places, side, each, least, head, stacked } = tableFit(ui, r, table),
    // A small glass shows the menu and the row it belongs to, nothing else.
    alone = head ? undefined : table.rows.find((row) => row.id === open),
    rows = alone ? [alone] : table.rows.slice(page * each, (page + 1) * each),
    c = ui.ctx,
    // A short list has roomier rows, up to a point.
    ROW = Math.min(Math.max(54, least + 8), (r.h - head) / rows.length);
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
  if (head) {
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
    c.fillRect(r.x, r.y + head - 3, r.w, 2);
  }
  let menu: (() => void) | undefined;
  rows.forEach((row, n) => {
    const box = {
        ...{ x: r.x, y: r.y + head - (head && 1) + n * ROW },
        ...{ w: r.w, h: ROW - 2 },
      },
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
      content: ({ style }) => {
        const colorOf = (i: number) =>
          row.tone && i === 1 ? toneOn(row.tone, style.ground) : style.text;
        if (stacked) {
          const { w, one, lines, below } = stacked,
            x = r.x + 14,
            [first, ...rest] = row.cells;
          let y = box.y + (box.h - below - 20 - lines * 18) / 2,
            left = x;
          const size = textWidth(ui, first!, 18) <= w ? 18 : LETTER,
            names = clampLines(ui, first!, w, 2, size, "label").lines;
          y -= (names.length - 1) * 9;
          for (const name of names) {
            drawText(ui, name, x, y, { size, color: style.text, width: w });
            y += 18;
          }
          y += 4;
          rest.forEach((cell, i) => {
            const text = one && i ? SMALL_GAP + cell : cell;
            drawText(ui, text, left, y, {
              ...{
                size: LETTER,
                color: colorOf(i + 1),
                width: x + w - left + 1,
              },
            });
            if (one) left += textWidth(ui, text, LETTER);
            else y += 18;
          });
          return;
        }
        row.cells.forEach((cell, i) => {
          const { w } = places[i]!,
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
              ...([size, colorOf(i)] as const),
            ),
          );
        });
      },
    });
    if (!row.run) ui.hits.at(-1)!.skipTab = true;
    if (!action) return;
    const air = box.h < 40 ? 2 : 6,
      high = stacked?.below ? 36 : Math.min(box.h - air * 2, 42),
      key = stacked?.below
        ? { x: box.x + 14, y: box.y + box.h - 42, w: box.w - 22, h: high }
        : {
            ...{ x: box.x + box.w - side + 4, y: box.y + (box.h - high) / 2 },
            ...{ w: side - 12, h: high },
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
        ...{ part: "action", fontSize: LETTER },
        // Open, it must still stand out on its row.
        selected:
          open === row.id && partPaint.action?.chosen !== partPaint.row?.chosen,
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
      menu = () => {
        // A press beside it closes it, and nothing under it answers.
        ui.hits.push({
          ...{ id: "menu-away", label: "Close", rect: r, skipTab: true },
          action: () => table.toggle?.(undefined),
        });
        drawMenu(ui, r, key, action.menu!);
      };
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
  const width = (text = "") => (text ? textWidth(ui, text, LETTER) : 0),
    most = (texts: readonly (string | undefined)[]) =>
      Math.max(...texts.map(width)),
    names = most(items.map((i) => i.label)),
    ends = most(items.map((i) => i.cells?.at(-1))),
    middles = most(items.map((i) => i.cells?.slice(0, -1).join(SMALL_GAP))),
    slope = slopeOf("action", 42),
    need = 24 + slope + names + (middles && middles + 16) + (ends && ends + 16),
    // What it takes stands under its name on a narrow glass.
    under = need > r.w && middles > 0,
    w = Math.min(r.w, Math.max(Math.min(r.w * 0.68, 330), need)),
    h = Math.max(34, Math.min(under ? 48 : 42, r.h / items.length - 2)),
    high = items.length * (h + 2),
    below = from.y + from.h + 6,
    above = from.y - 6 - high,
    foot = r.y + r.h + 6 - high,
    x = r.x + r.w - w,
    y = below <= foot ? below : above >= r.y ? above : Math.max(r.y, foot),
    // Right behind the middle where that is clear of both others.
    half = x + w * 0.52,
    middle =
      half >= x + 22 + names && half + middles + 16 <= x + w - slope - 12 - ends
        ? half
        : x + w - slope - 28 - ends - middles,
    c = ui.ctx;
  c.fillStyle = uiTheme.surface.panel;
  c.fillRect(x - 4, y - 4, w + 8, high + 6);
  items.forEach((item, i) => {
    const box = { x, y: y + i * (h + 2), w, h };
    ui.button("menu-" + item.id, item.label, box, item.run, {
      ...{ part: "action", variant: "secondary" },
      description: [item.label, ...(item.cells ?? [])].join(", "),
      content: ({ style }) => {
        const cells = item.cells ?? [],
          top = box.y + (h - LETTER) / 2,
          first = under ? box.y + (h - LETTER * 2 - 2) / 2 : top,
          own = { size: LETTER, color: style.text };
        drawText(ui, item.label, x + 12, first, { ...own, width: w - 24 });
        if (cells.length > 1)
          drawText(
            ui,
            cells.slice(0, -1).join(SMALL_GAP),
            under ? x + 12 : middle,
            under ? first + LETTER + 2 : top,
            own,
          );
        if (cells.length)
          drawText(ui, cells.at(-1)!, x + w - slope - 12, top, {
            ...{ ...own, align: "right" },
          });
      },
    });
  });
}

export interface ScreenCard {
  readonly id: string;
  readonly label: string;
  readonly name: string;
  /** Before the name, where a card is too low for its label: "1" for a lane. */
  readonly short?: string;
  /** At the end of its bar, as the grade of a material. */
  readonly mark?: string;
  readonly art?: ScreenArt;
  readonly facts?: readonly {
    readonly label: string;
    readonly value: string;
  }[];
  readonly state: Parameters<typeof drawStateBlock>[2];
  readonly action?: ScreenAction;
  /** Pressed beside its key: opens it. */
  readonly run?: () => void;
}
const CARD_GAP = 10,
  LINE_CARD = 108;
/** Orders side by side, or one over the other on a narrow glass. */
export function cardFit(ui: CanvasUI, r: Rect, cards: readonly ScreenCard[]) {
  const n = cards.length,
    wide = (text = "") => textWidth(ui, text, LETTER),
    least = Math.max(
      140,
      ...cards.map(
        (card) =>
          Math.max(
            wide(card.state.word) +
              (card.state.waiting ? 40 : 24) +
              slopeOf("row", 50),
            wide(card.action?.label) + 28 + slopeOf("action", 38),
            // Where it is low its name stands in its bar.
            r.h < 190
              ? wide(nameText(card.name)) +
                  (card.mark ? wide(card.mark) + 24 : 14)
              : twoLines(ui, nameText(card.name)),
            ...(card.facts ?? []).map((f) => wide(f.label) + wide(f.value) + 8),
          ) + 16,
      ),
    ),
    columns = Math.max(
      1,
      Math.min(n, 3, Math.floor((r.w + CARD_GAP) / (least + CARD_GAP))),
    );
  // Its key beside its state, or below it on a narrow glass.
  const beside = r.w >= 230,
    line = beside ? LINE_CARD : 158;
  if (columns > 1 || n < 2 || r.h < line * 2 + CARD_GAP)
    return {
      ...{ lines: false, beside: false, each: columns, h: r.h },
      w: (r.w - CARD_GAP * (columns - 1)) / columns,
    };
  const each = Math.min(n, Math.floor((r.h + CARD_GAP) / (line + CARD_GAP)));
  return {
    ...{ lines: true, beside, each, w: r.w },
    h: Math.min(beside ? 140 : 240, (r.h - CARD_GAP * (each - 1)) / each),
  };
}
/** Orders: what it is, a fact or two, how it stands, what one can do. */
export function drawCards(
  ui: CanvasUI,
  r: Rect,
  cards: readonly ScreenCard[],
  page = 0,
) {
  const { each, w, h, lines: under, beside: flat } = cardFit(ui, r, cards),
    shown = cards.slice(page * each, (page + 1) * each),
    barOf = (card: ScreenCard) =>
      w - 28 - (card.mark ? textWidth(ui, card.mark, LETTER) + 10 : 0),
    both = (card: ScreenCard) =>
      card.short && `${card.short} ${nameText(card.name)}`,
    // Every bar says its number, or none of them does.
    numbered = shown.every(
      (card) => textWidth(ui, both(card) ?? "", LETTER) <= barOf(card),
    );
  shown.forEach((card, i) => {
    const box = {
        x: r.x + (under ? 0 : i * (w + CARD_GAP)),
        y: r.y + (under ? i * (h + CARD_GAP) : 0),
        ...{ w, h },
      },
      x = box.x + 8,
      wide = w - 16,
      name = nameText(card.name),
      lines = clampLines(ui, name, wide, 2, 18, "label").lines,
      facts = card.facts ?? [],
      words = lines.length * 20,
      // On the flattest glass the whole card is the key.
      key =
        !card.action || (card.run && !flat && box.h < 128) ? 0 : flat ? 42 : 38,
      least = 48 + words + facts.length * 20 + 50 + (key && key + 6),
      // A low card says its name in its bar.
      low = flat || box.h < least,
      // Beside its key, or over it.
      share = flat && key ? wide * 0.55 : wide,
      high = flat ? 42 : Math.min(58, Math.max(38, box.h * 0.26)),
      block = {
        ...{ x, w: share, h: high },
        y: box.y + box.h - 8 - high - (flat || !key ? 0 : key + 6),
      };
    ui.panel(box);
    if (card.run) {
      const id = "card-" + card.id;
      if (ui.hover === id || isPressed(ui, id)) {
        ui.ctx.fillStyle = uiTheme.surface.raised;
        ui.ctx.fillRect(box.x + 1, box.y + 1, w - 2, h - 2);
      }
      pushControl(ui, {
        ...{ id, label: card.label, rect: box, action: card.run },
        a11y: {
          ...{ role: "button", label: `${card.label}, ${card.name}` },
          description: card.state.word,
        },
      });
    }
    drawSection(
      ui,
      { x, y: box.y + 8, w: wide, h: 24 },
      low ? (numbered && both(card)) || name : card.label,
      card.mark,
    );
    const top = box.y + 38,
      foot = low ? top : block.y - 6 - facts.length * 20;
    if (!low && card.art && foot - top - words > 26)
      drawArt(
        ui,
        { x, y: top, w: wide, h: foot - top - words - 4 },
        card.art,
        palette.text,
      );
    if (!low)
      lines.forEach((line, k) =>
        drawText(ui, line, x, foot - words + k * 20, {
          ...{ size: 18, name: true, color: palette.text, width: wide },
        }),
      );
    facts.forEach(({ label, value }, k) => {
      const y = foot + k * 20 + 2,
        end = textWidth(ui, value, LETTER);
      if (y + LETTER > block.y) return;
      drawText(ui, label, x, y, {
        ...{ size: LETTER, color: palette.muted, width: wide - end - 6 },
      });
      drawText(ui, value, x + wide, y, {
        ...{ size: LETTER, color: palette.text, align: "right" },
      });
    });
    drawStateBlock(ui, block, card.state);
    const { action } = card;
    if (!action || !key) return;
    drawButton(
      ui,
      "act-" + card.id,
      action.label,
      flat
        ? { ...block, x: x + share + 6, w: wide - share - 6 }
        : { x, y: box.y + box.h - 8 - key, w: wide, h: key },
      action.run ?? (() => {}),
      {
        ...{ disabled: action.disabled, pending: action.pending },
        // Only what is finished leads on.
        variant: action.main ? "primary" : "secondary",
        fontSize: flat ? LETTER : 18,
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
const numberWidth = (ui: CanvasUI, { most }: ScreenAmount) =>
  Math.max(24, textWidth(ui, String(most), 30) + 6);
/** With one step each way. */
export const amountLeast = (ui: CanvasUI, p: ScreenAmount) =>
  numberWidth(ui, p) + 2 * (36 + 4);
/** Less and more in single steps and in tens, with the number between them. */
export function drawAmount(ui: CanvasUI, r: Rect, p: ScreenAmount) {
  const tens = p.most > 10 && r.w >= 250,
    steps = tens ? [-10, -1, 1, 10] : [-1, 1],
    tall = r.h >= 56,
    // The number grows only while the keys keep their width.
    size = tall
      ? Math.max(
          30,
          Math.min(
            48,
            r.h * 0.62,
            (30 * (r.w - steps.length * 60)) / numberWidth(ui, p),
          ),
        )
      : 30,
    number = numberWidth(ui, p) * (size / 30),
    w = Math.min(tall ? 84 : 48, (r.w - number) / steps.length - 4),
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
        ...{
          part: "action",
          fontSize:
            tall && Math.abs(by) === 1
              ? Math.max(LARGE, Math.min(size, (w - 26) / 0.65))
              : LARGE,
        },
        disabled: p.pending || next === p.value,
        description: `${by < 0 ? "Less" : "More"} by ${Math.abs(by)}`,
      },
    );
  });
  const edge = half * (w + 4),
    room = r.w - edge * 2;
  drawText(ui, String(p.value), r.x + r.w / 2, r.y + (r.h - size) / 2, {
    ...{ size, color: palette.text, align: "center", width: room },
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
    low = r.h < 110,
    high = Math.min(74, r.h * 0.36),
    text = p.word.toUpperCase();
  let size = high * 0.72;
  while (size > LARGE && textWidth(ui, text, size, "title") > r.w - 28) size--;
  // Letters in lines, as on a wall of lamps.
  c.save();
  c.beginPath();
  if (low) c.rect(r.x, r.y, r.w, high);
  else for (let y = r.y; y < r.y + high; y += 5) c.rect(r.x, y, r.w, 3.9);
  c.clip();
  drawText(ui, text, r.x + r.w / 2, r.y + (high - size) / 2, {
    ...{ size, color, face: "title", align: "center", width: r.w - 20 },
  });
  c.restore();
  c.fillStyle = color;
  c.fillRect(r.x, r.y + high - 3, r.w, 3);
  let y = r.y + high + (low ? 6 : 12);
  for (const line of p.lines)
    for (const part of clampLines(ui, line, r.w, 2, LETTER, "label").lines) {
      drawText(ui, part, r.x, y, { size: LETTER, width: r.w });
      y += LETTER + 5;
    }
  if (!p.total) return;
  c.fillStyle = palette.line;
  if (low) y -= 5;
  else c.fillRect(r.x, y + 4, r.w, 1.5);
  drawText(ui, p.total.label, r.x, y + 14, {
    size: LETTER,
    color: palette.muted,
  });
  drawText(ui, p.total.value, r.x + r.w, y + 11, {
    ...{ size: LARGE, align: "right" },
  });
}
