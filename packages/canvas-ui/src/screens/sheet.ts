/**
 * The page of whoever uses a screen: few large tiles, large keys, and page keys in
 * place of long lists. A page is plain data; this lays it out for any glass. What
 * has no room goes to the next page. Letters never become smaller for it.
 */
import { drawButton } from "../kit/display/button";
import { drawIcon, type KitIcon } from "../kit/display/icon";
import { clampLines, drawText, textWidth } from "../kit/display/text";
import type { Rect } from "../layout";
import { type CanvasUI, palette } from "../toolkit";

export type ScreenTone = "good" | "warning" | "danger" | "quiet";
export const toneColor = (tone: ScreenTone | undefined) =>
  tone === "good"
    ? palette.green
    : tone === "warning"
      ? palette.gold
      : tone === "danger"
        ? palette.red
        : tone === "quiet"
          ? palette.muted
          : palette.blue;
/** Status is a shape as well as a colour. */
export const TONE_ICONS: Readonly<Record<ScreenTone, KitIcon>> = {
  good: "check",
  warning: "warning",
  danger: "close",
  quiet: "dash",
};
export type ScreenArt =
  KitIcon | ((ui: CanvasUI, r: Rect, color: string) => void);

export interface ScreenTile {
  readonly id: string;
  readonly label: string;
  readonly value?: string;
  readonly art?: ScreenArt;
  readonly tone?: ScreenTone;
  readonly chosen?: boolean;
  /** Without it the tile only shows something. */
  readonly run?: () => void;
  readonly disabled?: boolean;
  readonly description?: string;
}
export interface ScreenKeyButton {
  readonly id: string;
  readonly label: string;
  readonly run: () => void;
  readonly variant?: "primary" | "secondary" | "danger";
  readonly icon?: KitIcon;
  readonly disabled?: boolean;
  readonly pending?: boolean;
}
export interface ScreenSheet {
  /** Another one starts at its first page. */
  readonly id: string;
  readonly title: string;
  readonly icon?: ScreenArt;
  /** A picture as high as the page, with the headline and the tiles beside it. */
  readonly picture?: ScreenArt;
  readonly headline?: string;
  readonly headlineTone?: ScreenTone;
  /** Beside the keys where there is room: what one has to spend. */
  readonly note?: string;
  /** To the page before this one. */
  readonly back?: () => void;
  /** One large picture, number and word. */
  readonly figure?: {
    readonly art?: ScreenArt;
    readonly value: string;
    readonly label?: string;
    readonly tone?: ScreenTone;
    /** 0..1, as a bar. */
    readonly share?: number;
  };
  /** One or two short sentences. */
  readonly text?: string;
  readonly tiles?: readonly ScreenTile[];
  /** What one can do here, at most three. */
  readonly keys?: readonly ScreenKeyButton[];
}

const GAP = 8,
  KEY_H = 42,
  LETTER = 16,
  LARGE = 20,
  /** Between the edge of a key, its sign and its word. */
  KEY_AIR = 28,
  /** A tile so high has the value under its label where they are too long. */
  TWO_LINES = 46;
export const drawArt = (
  ui: CanvasUI,
  r: Rect,
  art: ScreenArt,
  color: string,
) => {
  if (typeof art === "function") return art(ui, r, color);
  const s = Math.min(r.w, r.h);
  drawIcon(
    ui,
    { x: r.x + (r.w - s) / 2, y: r.y + (r.h - s) / 2, w: s, h: s },
    art,
    // Thicker lines than in a window: from the room one is hardly a pixel.
    { color, weight: s < 40 ? 1.35 : 1.45 },
  );
};

/** Draws a page into the room that the frame leaves. `page` counts from 0; the
 * number of pages comes back. */
export function drawSheet(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  at: { page: number; turn: (page: number) => void },
): number {
  const upright = r.h > r.w,
    tiles = sheet.tiles ?? [],
    keys = sheet.keys ?? [];
  let body: Rect = { ...r };
  // The keys stay where they are, so their room is taken before it is known
  // whether the tiles need a second page.
  const measure = () => grid(ui, body, tiles, upright);
  const needsKeys = keys.length > 0 || !!sheet.back || !!sheet.note;
  // On an upright glass the keys stand one above the other over the way back.
  const keyRows = needsKeys ? (upright ? keys.length + 1 : 1) : 0;
  if (keyRows) body.h -= keyRows * KEY_H + (keyRows - 1) * GAP + 10;
  if (sheet.picture) {
    const part = upright
      ? { ...body, h: body.h * 0.44 }
      : {
          ...body,
          // A sign needs less than a map.
          w:
            typeof sheet.picture === "string"
              ? body.w * 0.32
              : Math.min(body.w * (body.w < 400 ? 0.46 : 0.54), body.h * 1.7),
        };
    drawArt(ui, part, sheet.picture, toneColor(sheet.headlineTone));
    body = upright
      ? { ...body, y: body.y + part.h + GAP, h: body.h - part.h - GAP }
      : { ...body, x: body.x + part.w + 14, w: body.w - part.w - 14 };
  }
  if (sheet.headline) {
    const lines = clampLines(ui, sheet.headline, body.w, 2, LARGE, "label"),
      h = lines.lines.length * (LARGE + 2) + 6;
    lines.lines.forEach((line, i) =>
      drawText(ui, line, body.x, body.y + i * (LARGE + 2), {
        ...{ size: LARGE, width: body.w },
        color: toneColor(sheet.headlineTone),
      }),
    );
    body = { ...body, y: body.y + h, h: body.h - h };
  }
  const place = () => {
    if (!sheet.figure && !sheet.text) return undefined;
    if (!tiles.length) return body;
    // Beside the tiles, or above them on an upright glass.
    return upright
      ? { ...body, h: Math.min(body.h * 0.4, 150) }
      : { ...body, w: Math.min(body.w * 0.4, 250) };
  };
  const figure = place(),
    whole = body;
  const rest = () => {
    if (!figure) return body;
    return upright
      ? {
          ...body,
          y: body.y + figure.h + GAP,
          h: body.h - figure.h - GAP,
        }
      : { ...body, x: body.x + figure.w + 14, w: body.w - figure.w - 14 };
  };
  body = tiles.length ? rest() : body;
  let cells = measure();
  // On a narrow glass the picture has a page of its own, before the tiles.
  const alone =
    !!figure && !upright && tiles.some((t) => tooLong(ui, t, cells));
  if (alone) {
    body = whole;
    cells = measure();
  }
  const count = () => Math.ceil(tiles.length / cells.each) + (alone ? 1 : 0);
  if (count() > 1 && !keyRows) {
    body = { ...body, h: body.h - KEY_H - 10 };
    cells = measure();
  }
  const pages = count(),
    page = Math.min(at.page, Math.max(0, pages - 1)),
    from = (alone ? page - 1 : page) * cells.each;
  if (figure && (!alone || !page))
    drawFigure(
      ui,
      alone ? body : figure,
      sheet,
      (alone || !tiles.length) && !upright,
    );
  tiles.slice(Math.max(0, from), from + cells.each).forEach((tile, i) => {
    const column = i % cells.columns,
      row = Math.floor(i / cells.columns);
    drawTile(
      ui,
      {
        x: body.x + column * (cells.w + cells.gap),
        y: body.y + row * (cells.h + cells.gap),
        ...{ w: cells.w, h: cells.h },
      },
      tile,
      cells.pictures,
    );
  });
  drawKeys(ui, r, sheet, upright, { page, pages, turn: at.turn });
  return Math.max(1, pages);
}

const markOf = (h: number) => Math.min(30, h - 16);
/** The name of a tile has not even a line of its own. */
const tooLong = (
  ui: CanvasUI,
  { label, art }: ScreenTile,
  cell: { w: number; h: number; pictures: unknown },
) =>
  !cell.pictures &&
  textWidth(ui, label, LETTER) > cell.w - 20 - (art ? markOf(cell.h) + 9 : 0);

/** How many tiles fit, and how large they are. */
function grid(
  ui: CanvasUI,
  r: Rect,
  tiles: readonly ScreenTile[],
  upright: boolean,
) {
  const facts = !tiles.some((t) => t.run),
    // Facts lie closer than things to press.
    gap = facts ? 6 : GAP,
    pictures = tiles.some((t) => typeof t.art === "function"),
    // On a narrow glass a picture stands beside its name, one tile a row.
    beside = pictures && r.w < 300,
    least = beside
      ? { w: r.w, h: 70 }
      : pictures
        ? { w: 146, h: 82 }
        : { w: 168, h: 50 },
    // A name breaks between its words, never within one.
    word =
      pictures && !beside
        ? Math.max(
            ...tiles
              .flatMap(({ label }) => label.split(" "))
              .map((part) => textWidth(ui, part, LETTER)),
          )
        : 0,
    narrow = Math.max(upright && !pictures ? 100 : least.w, word + 20),
    most = Math.floor((r.w + gap) / (narrow + gap)),
    fits = Math.max(1, Math.min(5, most)),
    columns = !pictures && (upright || (facts && tiles.length <= 3)) ? 1 : fits,
    w = (r.w - gap * (columns - 1)) / columns;
  // Facts need one line as long as every value has room beside its name.
  if (
    facts &&
    !pictures &&
    tiles.every(
      ({ label, value = "", art }) =>
        textWidth(ui, label, LETTER) + textWidth(ui, value, LETTER) + 30 <=
        w - (art ? 32 : 0),
    )
  )
    least.h = 36;
  const rows = Math.floor((r.h + gap) / (least.h + gap)),
    shown = Math.max(1, Math.min(4, rows)),
    // Few tiles are not stretched over the whole glass.
    used = Math.min(shown, Math.max(1, Math.ceil(tiles.length / columns)));
  return {
    pictures: beside ? ("beside" as const) : pictures && ("above" as const),
    ...{ columns, each: columns * shown, gap, w },
    h: Math.min(least.h * 1.7, (r.h - gap * (used - 1)) / used),
  };
}

const lettersOf = (ui: CanvasUI, text: string, w: number, most = 2) =>
  clampLines(ui, text, w, most, LETTER, "label").lines;
function drawTile(
  ui: CanvasUI,
  r: Rect,
  tile: ScreenTile,
  pictures: false | "above" | "beside",
) {
  const run = tile.run,
    color = toneColor(tile.tone);
  const inside = (ink: string, dy: number) => {
    const x = r.x + 10,
      w = r.w - 20,
      y = r.y + dy,
      value = tile.value;
    let large = LARGE;
    if (pictures === "beside") {
      const line = LETTER + 1,
        under = value ? LARGE + 3 : 0,
        lines = lettersOf(
          ui,
          tile.label,
          w - 66,
          Math.floor((r.h - 10 - under) / line),
        ),
        top = y + (r.h - lines.length * line - under) / 2;
      if (tile.art)
        drawArt(ui, { x, y: y + 8, w: 56, h: r.h - 16 }, tile.art, color);
      lines.forEach((part, i) =>
        drawText(ui, part, x + 66, top + i * line, {
          ...{ size: LETTER, color: ink, width: w - 66 },
        }),
      );
      if (value)
        drawText(ui, value, x + 66, top + lines.length * line + 2, {
          ...{ size: LARGE, color, width: w - 66 },
        });
      return;
    }
    if (pictures) {
      const lines = lettersOf(ui, tile.label, w),
        text = lines.length * (LETTER + 1),
        art = r.h - text - 14,
        wide = value ? textWidth(ui, value, LARGE) : 0;
      if (tile.art)
        drawArt(
          ui,
          { x, y: y + 7, w: Math.max(20, w - wide - 8), h: art - 3 },
          tile.art,
          color,
        );
      if (value)
        drawText(ui, value, x + w, y + 7 + (art - LARGE) / 2, {
          ...{ size: LARGE, align: "right", color, width: w },
        });
      lines.forEach((line, i) =>
        drawText(ui, line, x, y + r.h - text - 5 + i * (LETTER + 1), {
          ...{ size: LETTER, color: ink, width: w },
        }),
      );
      return;
    }
    const mark = tile.art ? markOf(r.h) : 0,
      left = x + (mark ? mark + 9 : 0),
      room = x + w - left,
      name = textWidth(ui, tile.label, LETTER),
      besides = () => room - (value ? textWidth(ui, value, large) + 10 : 0);
    // A smaller value rather than half a word.
    if (r.h < TWO_LINES && name > besides()) large = LETTER;
    const beside = besides(),
      one = name <= beside;
    if (tile.art)
      drawArt(
        ui,
        { x, y: y + (r.h - mark) / 2, w: mark, h: mark },
        tile.art,
        color,
      );
    if (one || r.h < TWO_LINES) {
      const lines = one ? [tile.label] : lettersOf(ui, tile.label, beside);
      const top = y + (r.h - lines.length * (LETTER + 1)) / 2;
      lines.forEach((line, i) =>
        drawText(ui, line, left, top + i * (LETTER + 1), {
          ...{ size: LETTER, color: ink, width: beside },
        }),
      );
      if (value)
        drawText(ui, value, x + w, y + (r.h - large) / 2, {
          ...{ size: large, align: "right", color },
        });
      return;
    }
    // The label above, the value under it.
    const top = y + (r.h - LETTER - (value ? LARGE + 3 : 0)) / 2;
    drawText(ui, tile.label, left, top, {
      ...{ size: LETTER, color: ink, width: room },
    });
    if (value)
      drawText(ui, value, left, top + LETTER + 3, {
        ...{ size: LARGE, color, width: room },
      });
  };
  if (run) {
    ui.button("tile-" + tile.id, tile.label, r, run, {
      variant: "secondary",
      ...{ selected: tile.chosen, disabled: tile.disabled },
      description:
        tile.description ?? tile.label + (tile.value ? ", " + tile.value : ""),
      content: ({ style, offset }) =>
        inside(tile.disabled ? palette.muted : style.text, offset),
    });
    return;
  }
  const c = ui.ctx;
  c.fillStyle = palette.well;
  c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = color;
  c.fillRect(r.x, r.y, 4, r.h);
  inside(palette.text, 0);
}

/** The large picture with its number, a bar and a sentence. */
function drawFigure(
  ui: CanvasUI,
  r: Rect,
  { figure: f, text }: ScreenSheet,
  beside: boolean,
) {
  const color = toneColor(f?.tone);
  let words = r;
  if (f?.art) {
    const part = beside
      ? { ...r, w: r.w * 0.42 }
      : { ...r, h: Math.max(44, r.h * (text ? 0.36 : 0.46)) };
    drawArt(ui, part, f.art, color);
    words = beside
      ? { ...r, x: r.x + part.w + 16, w: r.w - part.w - 16 }
      : { ...r, y: r.y + part.h + 6, h: r.h - part.h - 6 };
  }
  const lines = text
    ? ui.wrap(text, words.w, LETTER, "label").map((line) => line.trimEnd())
    : [];
  let size = Math.min(44, words.h * 0.34);
  while (f && size > LARGE && textWidth(ui, f.value, size) > words.w) size--;
  const bar = f?.share === undefined ? 0 : 20,
    label = f?.label ? LETTER + 3 : 0,
    head = f ? size + label + bar + 6 : 0,
    line = LETTER + 3,
    room = Math.max(0, Math.floor((words.h - head) / line)),
    shown = lines.slice(0, room);
  if (lines.length > room) ui.screen?.cut?.(text!);
  let y = words.y + Math.max(0, (words.h - head - shown.length * line) / 2);
  if (f) {
    drawText(ui, f.value, words.x, y, { size, color, width: words.w });
    y += size + 2;
    if (f.label) {
      drawText(ui, f.label, words.x, y, {
        ...{ size: LETTER, color: palette.text, width: words.w },
      });
      y += label;
    }
    if (f.share !== undefined) {
      ui.bar({ x: words.x, y: y + 3, w: words.w, h: 11 }, f.share, color);
      y += bar;
    }
    y += 6;
  }
  for (const part of shown) {
    drawText(ui, part, words.x, y, {
      ...{ size: LETTER, color: palette.text, width: words.w },
    });
    y += line;
  }
}

function drawKeys(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  upright: boolean,
  at: { page: number; pages: number; turn: (page: number) => void },
) {
  const keys = sheet.keys ?? [],
    end = r.y + r.h - KEY_H;
  const key = (k: ScreenKeyButton, box: Rect) => {
    const size = LARGE - 2,
      // A sign alone rather than half a word.
      whole =
        !k.icon || textWidth(ui, k.label, size) + size + 2 + KEY_AIR <= box.w;
    drawButton(ui, "key-" + k.id, whole ? k.label : "", box, k.run, {
      ...{ variant: k.variant ?? "secondary", icon: k.icon },
      ...{ disabled: k.disabled, pending: k.pending, fontSize: size },
      description: k.label,
    });
  };
  let left = r.x,
    right = r.x + r.w;
  if (sheet.back) {
    const w = at.pages < 2 ? (upright ? r.w : 92) : r.w < 300 ? 46 : 92;
    key(
      { id: "back", label: "Back", icon: "chevron-left", run: sheet.back },
      { x: left, y: end, w, h: KEY_H },
    );
    left += w + GAP;
  }
  if (at.pages > 1) {
    const turn = (id: string, by: number, x: number) =>
      drawButton(
        ui,
        "key-" + id,
        "",
        { x, y: end, w: 46, h: KEY_H },
        () => at.turn(at.page + by),
        {
          icon: by < 0 ? "arrow-left" : "arrow-right",
          disabled: by < 0 ? !at.page : at.page + 1 >= at.pages,
          description: by < 0 ? "Page before" : "Next page",
        },
      );
    const count = `${at.page + 1}/${at.pages}`,
      w = textWidth(ui, count, LARGE);
    turn("next", 1, right - 46);
    drawText(ui, count, right - 46 - 8 - w, end + (KEY_H - LARGE) / 2, {
      ...{ size: LARGE, color: palette.text },
    });
    turn("before", -1, right - 46 - 16 - w - 46);
    right -= 46 * 2 + 16 + w + GAP;
  }
  if (sheet.note && !keys.length) {
    const w = textWidth(ui, sheet.note, LETTER);
    if (w <= right - left)
      drawText(ui, sheet.note, left + 4, end + (KEY_H - LETTER) / 2, {
        ...{ size: LETTER, color: palette.gold },
      });
  }
  if (!keys.length) return;
  if (upright) {
    keys.forEach((k, i) =>
      key(k, {
        ...{ x: r.x, w: r.w, h: KEY_H },
        y: end - (keys.length - i) * (KEY_H + GAP),
      }),
    );
    return;
  }
  const w = Math.min(
    230,
    (right - left - GAP * (keys.length - 1)) / keys.length,
  );
  // From the right, where the way on is.
  keys.forEach((k, i) =>
    key(k, {
      ...{ y: end, w, h: KEY_H },
      x: right - (keys.length - i) * (w + GAP) + GAP,
    }),
  );
}
