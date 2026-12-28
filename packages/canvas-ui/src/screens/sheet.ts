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
  /** In place of the one of its tone: that of a part of the station. */
  readonly color?: string;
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
  /** In place of the title on a narrow glass. */
  readonly short?: string;
  readonly icon?: ScreenArt;
  /** The page is clear: what lies behind the glass is its picture. */
  readonly through?: boolean;
  /** A picture as high as the page, with the headline and the tiles beside it. */
  readonly picture?: ScreenArt;
  /** Width over height of the picture: it gets no more room than it fills. */
  readonly pictureShape?: number;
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
  /** More to press beside the picture, on a glass that has room for all of it. */
  readonly extra?: readonly ScreenTile[];
  /** What one can do here, at most three. */
  readonly keys?: readonly ScreenKeyButton[];
  /** What is different on a glass that is small both ways. */
  readonly small?: Partial<ScreenSheet>;
}

/** Under words before a camera picture. */
export const THROUGH = "rgba(4,7,16,0.72)";
const GAP = 8,
  KEY_H = 42,
  LETTER = 16,
  LARGE = 20,
  /** Between the edge of a key, its sign and its word. */
  KEY_AIR = Math.ceil(2 * KEY_H * 0.3) + 8,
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

/** One page of a sheet, ready to be drawn. */
type Leaf = () => void;
interface Drawing {
  readonly typed?: number;
  readonly shown?: (count: number, of: number) => void;
  /** The height for a map that leaves so much width beside it for the keys. */
  readonly deep?: { readonly h: number; readonly keys: number };
}

/** Draws a page into the room that the frame leaves. `page` counts from 0; the
 * number of pages comes back. */
export function drawSheet(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  at: {
    page: number;
    turn: (page: number) => void;
    /** So many tiles are on the glass by now. */
    typed?: number;
    /** Told how many of the tiles of this page were drawn, and of how many. */
    shown?: (count: number, of: number) => void;
  },
): number {
  const upright = r.h > r.w,
    keys = sheet.keys ?? [],
    // The lowest row has the way back and the page keys, when there are any.
    low = !!sheet.back || !!sheet.note,
    needed = keys.map((k) => Math.ceil(textWidth(ui, k.label, LETTER)) + 26),
    total = needed.reduce((n, w) => n + w + GAP, -GAP),
    // Leave a row for navigation, or wrap the actions on a small glass.
    separate = (turns: boolean) =>
      !upright &&
      keys.length > 0 &&
      (turns || !!sheet.back) &&
      r.w <
        (sheet.back ? 92 + GAP : 0) +
          (turns ? (r.w < 300 ? 108 : 180) : 0) +
          total,
    wrap = !upright && total > r.w,
    rowsFor = (turns: boolean) =>
      upright
        ? keys.length + (low || turns ? 1 : 0)
        : Number(!!(low || turns || keys.length)) +
          Number(separate(turns)) +
          Number(wrap);
  // The keys stay where they are, so their room is taken before it is known
  // whether the rest needs a second page.
  const above = (rows: number) =>
    rows ? { ...r, h: r.h - rows * KEY_H - (rows - 1) * GAP - 10 } : r;
  let keyRows = rowsFor(false),
    // Beside its keys a map is as high as the glass: a flat one has little height.
    leaves =
      sheet.pictureShape && !upright && !low && keyRows === 1
        ? leavesOf(ui, above(1), sheet, upright, {
            ...at,
            deep: { h: r.h, keys: total },
          })
        : [];
  if (leaves.length !== 1)
    leaves = leavesOf(ui, above(keyRows), sheet, upright, at);
  if (leaves.length > 1 && keyRows !== rowsFor(true)) {
    keyRows = rowsFor(true);
    leaves = leavesOf(ui, above(keyRows), sheet, upright, at);
  }
  const pages = leaves.length,
    page = Math.min(at.page, pages - 1);
  if (sheet.through) {
    // Words and keys stand on dark ground, whatever the picture is.
    const c = ui.ctx,
      wide = sheet.headline ? textWidth(ui, sheet.headline, LARGE) : 0;
    c.fillStyle = THROUGH;
    if (wide) c.fillRect(r.x - 6, r.y - 5, wide + 12, LARGE + 10);
    if (keyRows)
      c.fillRect(0, r.y + r.h - keyRows * (KEY_H + GAP), ui.width, ui.height);
  }
  leaves[page]!();
  drawKeys(ui, r, sheet, upright, {
    page,
    pages,
    turn: at.turn,
    separate: separate(pages > 1),
    needed,
    wrap,
  });
  return pages;
}

/** Everything on one page where it has room. Where it has not, the sentence goes to a
 * page of its own first, then the picture: what one gets for it and what one can do
 * stay together. Else the picture, the words and the tiles each on their own. */
function leavesOf(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  upright: boolean,
  { deep, ...at }: Drawing = {},
): Leaf[] {
  const { picture, figure, text, tiles, extra } = sheet,
    fit = (part: ScreenSheet) =>
      (deep && leavesFor(ui, r, part, upright, { ...at, deep }, true)) ??
      leavesFor(ui, r, part, upright, at, true),
    more = tiles?.length ? [] : (extra ?? []);
  // Two of them at least, or none.
  for (let n = more.length; n > 1; n--) {
    const near = { ...sheet, tiles: more.slice(0, n) },
      all =
        fit(near) ?? (upright ? fit({ ...near, text: undefined }) : undefined);
    if (all) return all;
  }
  const all = fit(sheet);
  if (all) return all;
  const own = (part: Partial<ScreenSheet>) =>
    leavesFor(ui, r, { ...part, id: "", title: "" }, upright, at)!;
  if (figure && text) {
    const most = fit({ ...sheet, text: undefined });
    if (most) return [...most, ...own({ text })];
  }
  if (figure && picture) {
    const most = fit({ ...sheet, picture: undefined });
    if (most) return [...most, ...own({ picture })];
    const least =
      text && fit({ ...sheet, ...{ picture: undefined, text: undefined } });
    if (least) return [...least, ...own({ picture }), ...own({ text })];
  }
  return leavesFor(ui, r, sheet, upright, at)!;
}
function leavesFor(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  upright: boolean,
  { typed = Infinity, shown, deep }: Drawing,
  /** Undefined comes back when it is not all together on a page. */
  together = false,
): Leaf[] | undefined {
  const { picture, figure, pictureShape: shape = 0 } = sheet,
    tiles = sheet.tiles ?? [],
    words = !!figure || !!sheet.text;
  const headline = (body: Rect, most: number) => {
    const { lines, fits } = broken(ui, sheet.headline ?? "", body.w, LARGE),
      h = sheet.headline ? Math.min(most, lines.length) * (LARGE + 2) + 6 : 0;
    return {
      fits: !sheet.headline || (fits && lines.length <= most),
      rest: { ...body, y: body.y + h, h: body.h - h },
      draw: () =>
        sheet.headline &&
        clampLines(
          ui,
          sheet.headline,
          body.w,
          most,
          LARGE,
          "label",
        ).lines.forEach((line, i) =>
          drawText(ui, line, body.x, body.y + i * (LARGE + 2), {
            ...{ size: LARGE, width: body.w },
            color: toneColor(sheet.headlineTone),
          }),
        ),
    };
  };
  const drawPicture = (part: Rect) =>
    drawArt(ui, part, picture!, toneColor(sheet.headlineTone));
  const tilePages = (body: Rect, before: Leaf): Leaf[] => {
    const cells = grid(ui, body, tiles, upright);
    return Array.from(
      { length: Math.ceil(tiles.length / cells.each) },
      (_, n) => {
        const from = n * cells.each,
          of = Math.min(cells.each, tiles.length - from);
        return () => {
          before();
          shown?.(Math.min(of, typed), of);
          tiles
            .slice(from, from + Math.min(cells.each, typed))
            .forEach((tile, i) =>
              drawTile(
                ui,
                {
                  x: body.x + (i % cells.columns) * (cells.w + cells.gap),
                  y:
                    body.y +
                    Math.floor(i / cells.columns) * (cells.h + cells.gap),
                  ...{ w: cells.w, h: cells.h },
                },
                tile,
                cells.pictures,
              ),
            );
        };
      },
    );
  };

  // All of it together.
  let body = r,
    part = r;
  if (picture && !words && !tiles.length && !sheet.headline) {
    // It is all there is.
  } else if (picture && upright) {
    part = { ...r, h: Math.min(r.h * 0.44, shape ? r.w / shape : r.h) };
    body = { ...r, y: r.y + part.h + GAP, h: r.h - part.h - GAP };
  } else if (picture) {
    // A sign needs less than a map.
    const w =
      typeof picture === "string"
        ? r.w * 0.32
        : Math.min(
            r.w * (r.w < 400 ? 0.46 : 0.54),
            (deep?.h ?? r.h) * (shape ? Math.max(0.8, shape) : 1.7),
          );
    part = { ...r, w, h: deep?.h ?? r.h };
    body = { ...r, x: r.x + w + 14, w: r.w - w - 14 };
    if (deep && body.w < deep.keys) return undefined;
  }
  const head = headline(body, 2),
    { rest } = head,
    both = words && tiles.length > 0,
    // A sentence alone stands above the tiles. A figure stands beside them, or
    // above them on an upright glass.
    above = upright || !figure,
    said = !both
      ? rest
      : above
        ? {
            ...rest,
            h: figure
              ? Math.min(rest.h * 0.4, 150)
              : ui.wrap(sheet.text!, rest.w, LETTER, "label").length *
                (LETTER + 3),
          }
        : { ...rest, w: Math.min(rest.w * 0.4, 250) },
    figures = words ? figureOf(ui, said, sheet, upright || both) : undefined,
    tiled = !both
      ? rest
      : above
        ? { ...rest, y: rest.y + said.h + GAP, h: rest.h - said.h - GAP }
        : { ...rest, x: rest.x + said.w + 14, w: rest.w - said.w - 14 },
    top = () => {
      if (picture) drawPicture(part);
      head.draw();
      figures?.draw();
    },
    all = tiles.length ? tilePages(tiled, top) : [top];
  if (
    head.fits &&
    (!figures || figures.fits) &&
    (!tiles.length || grid(ui, tiled, tiles, upright).fits) &&
    // A map is not drawn again beside every few facts.
    (!picture || all.length === 1)
  )
    return all;
  if (together) return undefined;

  // One after the other.
  const leaves: Leaf[] = [];
  let over = headline(r, 3),
    first = over.rest;
  if (picture) {
    const { draw, rest } = over;
    leaves.push(() => {
      draw();
      drawPicture(rest);
    });
    // Its page has said it.
    over = { ...over, draw: () => {} };
    first = r;
  }
  const { draw: before } = over;
  if (words) {
    const { draw, more } = figureOf(ui, first, sheet, upright);
    leaves.push(
      () => {
        before();
        draw();
      },
      ...more(r),
    );
  }
  if (tiles.length)
    leaves.push(...tilePages(words ? r : first, words ? () => {} : before));
  return leaves;
}

const markOf = (h: number) => Math.min(30, h - 16);
/** Room for the sign of a line: a picture of a thing is wider than an icon. */
const signOf = (art: ScreenArt | undefined, h: number) =>
  !art ? 0 : typeof art === "function" ? 58 : markOf(h);
/** A name or a figure has not even a line of its own. */
const tooLong = (
  ui: CanvasUI,
  { label, value, art }: ScreenTile,
  cell: { w: number; h: number },
) =>
  Math.max(
    textWidth(ui, label, LETTER),
    value ? textWidth(ui, value, LARGE) : 0,
  ) >
  cell.w - 20 - (art ? signOf(art, cell.h) + 9 : 0);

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
    // A text screen lists its goods line by line.
    listed = !!ui.screen?.text && tiles.length > 0 && r.w >= 300,
    pictures = !listed && tiles.some((t) => typeof t.art === "function"),
    // On a narrow glass a picture stands beside its name, one tile a row.
    beside = pictures && r.w < 300,
    least = beside
      ? { w: r.w, h: 70 }
      : pictures
        ? { w: 146, h: 82 }
        : { w: 168, h: listed ? 36 : upright ? 40 : 50 },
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
    wide = (columns: number) => (r.w - gap * (columns - 1)) / columns;
  let columns =
    !pictures && (upright || (facts && tiles.length <= 3))
      ? 1
      : Math.max(1, Math.min(5, most));
  // Two lines are what a name gets under its picture.
  while (
    pictures &&
    columns > 1 &&
    tiles.some(({ label }) => {
      const { lines, fits } = broken(ui, label, wide(columns) - 20, LETTER);
      return !fits || lines.length > 2;
    })
  )
    columns--;
  // A long choice or reading needs a wider column. Paging is cheaper than
  // losing the part of a name that distinguishes two controls.
  while (
    !pictures &&
    !listed &&
    columns > 1 &&
    tiles.some((t) => tooLong(ui, t, { w: wide(columns), h: least.h }))
  )
    columns--;
  // A line of a list is as long as every name and price needs.
  if (listed)
    columns =
      columns > 1 &&
      tiles.every(
        ({ label, value = "", art }) =>
          textWidth(ui, label, LETTER) + textWidth(ui, value, LARGE) + 30 <=
          wide(2) - (art ? signOf(art, 36) + 9 : 0),
      )
        ? 2
        : 1;
  const w = wide(columns);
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
  // A short portrait row is only useful when the label and value can
  // actually sit side by side. Otherwise reserve both lines before paging.
  if (
    !pictures &&
    least.h < TWO_LINES &&
    tiles.some(
      ({ label, value, art }) =>
        value &&
        textWidth(ui, label, LETTER) +
          textWidth(ui, value, LETTER) +
          30 +
          (art ? signOf(art, TWO_LINES) + 9 : 0) >
          w,
    )
  )
    least.h = TWO_LINES;
  const rows = Math.floor((r.h + gap) / (least.h + gap)),
    shown = Math.max(
      1,
      Math.min(listed ? 5 : upright && !pictures ? 8 : 4, rows),
    ),
    // Few tiles are not stretched over the whole glass.
    used = Math.min(shown, Math.max(1, Math.ceil(tiles.length / columns))),
    h = Math.min(least.h * 1.7, (r.h - gap * (used - 1)) / used);
  return {
    pictures: beside ? ("beside" as const) : pictures && ("above" as const),
    ...{ columns, each: columns * shown, gap, w, h },
    /** Every name and figure is whole. */
    fits:
      rows > 0 &&
      (pictures ||
        least.h < TWO_LINES ||
        !tiles.some((t) => tooLong(ui, t, { w, h }))),
  };
}
/** The lines of a text, and whether every word has room in them. */
function broken(ui: CanvasUI, text: string, w: number, size: number) {
  const lines = ui.wrap(text, w, size, "label").map((line) => line.trimEnd());
  return { lines, fits: lines.every((line) => textWidth(ui, line, size) <= w) };
}

const lettersOf = (ui: CanvasUI, text: string, w: number, most = 2) =>
  clampLines(ui, text, w, most, LETTER, "label").lines;
export function drawTile(
  ui: CanvasUI,
  r: Rect,
  tile: ScreenTile,
  pictures: false | "above" | "beside",
) {
  const run = tile.run,
    color = tile.color ?? toneColor(tile.tone);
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
          w - 58,
          Math.floor((r.h - 10 - under) / line),
        ),
        top = y + (r.h - lines.length * line - under) / 2;
      if (tile.art)
        drawArt(ui, { x, y: y + 8, w: 50, h: r.h - 16 }, tile.art, color);
      lines.forEach((part, i) =>
        drawText(ui, part, x + 58, top + i * line, {
          ...{ size: LETTER, color: ink, width: w - 58 },
        }),
      );
      if (value)
        drawText(ui, value, x + 58, top + lines.length * line + 2, {
          ...{ size: LARGE, color, width: w - 58 },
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
    const name = textWidth(ui, tile.label, LETTER),
      sign = signOf(tile.art, r.h),
      // The name before a sign that says nothing more.
      mark = !tile.value && name <= w && name > w - sign - 9 ? 0 : sign,
      left = x + (mark ? mark + 9 : 0),
      room = x + w - left,
      besides = () => room - (value ? textWidth(ui, value, large) + 10 : 0);
    // A smaller value rather than half a word.
    if (r.h < TWO_LINES && name > besides()) large = LETTER;
    const beside = besides(),
      one = name <= beside,
      parts = one ? undefined : broken(ui, tile.label, beside, LETTER),
      // The value keeps its place at the end, as in the rows without a long name.
      two = !!parts?.fits && parts.lines.length <= 2;
    if (tile.art && mark)
      drawArt(
        ui,
        typeof tile.art === "function"
          ? { x, y: y + 3, w: mark, h: r.h - 6 }
          : { x, y: y + (r.h - mark) / 2, w: mark, h: mark },
        tile.art,
        color,
      );
    if (one || two || !value || r.h < TWO_LINES) {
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
      content: ({ style, offset }) => {
        if (ui.screen?.text && r.h >= TWO_LINES)
          ui.ctx.strokeRect(r.x + 3.5, r.y + 3.5 + offset, r.w - 7, r.h - 7);
        inside(tile.disabled ? palette.muted : style.text, offset);
      },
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
function figureOf(
  ui: CanvasUI,
  r: Rect,
  { figure: f, text }: ScreenSheet,
  below: boolean,
) {
  const color = toneColor(f?.tone),
    line = LETTER + 3,
    label = f?.label ? LETTER + 3 : 0,
    bar = f?.share === undefined ? 0 : 20,
    lines = (w: number) =>
      text
        ? ui.wrap(text, w, LETTER, "label").map((part) => part.trimEnd())
        : [];
  const place = (art: "beside" | "above" | "none") => {
    let words = r,
      picture: Rect | undefined;
    if (art === "beside") {
      picture = { ...r, w: r.w * 0.42 };
      words = { ...r, x: r.x + picture.w + 16, w: r.w - picture.w - 16 };
    } else if (art === "above") {
      picture = { ...r, h: Math.max(44, r.h * (text ? 0.36 : 0.46)) };
      words = { ...r, y: r.y + picture.h + 6, h: r.h - picture.h - 6 };
    }
    let size = Math.max(LARGE, Math.min(44, words.h * 0.34));
    while (f && size > LARGE && textWidth(ui, f.value, size) > words.w) size--;
    const said = lines(words.w),
      room = () =>
        Math.max(
          0,
          Math.floor((words.h - (f ? size + label + bar + 8 : 0)) / line),
        );
    // A smaller number before a second page.
    while (f && size > LARGE && said.length > room()) size--;
    const wide = Math.max(
      f ? textWidth(ui, f.value, size) : 0,
      f?.label ? textWidth(ui, f.label, LETTER) : 0,
    );
    return {
      ...{ picture, words, size, said, room: room() },
      fits:
        wide <= words.w &&
        said.length <= room() &&
        (!f || words.h >= size + label + bar),
    };
  };
  const ways = (
      f?.art
        ? below
          ? ["above", "none"]
          : ["beside", "above", "none"]
        : ["none"]
    ) as ("beside" | "above" | "none")[],
    places = ways.map(place),
    { picture, words, size, said, room, fits } =
      places.find((p) => p.fits) ?? places.at(-1)!,
    shown = said.slice(0, room);
  const write = (
    parts: readonly string[],
    x: number,
    from: number,
    w: number,
  ) =>
    parts.forEach((part, i) =>
      drawText(ui, part, x, from + i * line, {
        ...{ size: LETTER, color: palette.text, width: w },
      }),
    );
  return {
    fits,
    draw() {
      const head = f ? size + label + bar + 8 : 0;
      // A sentence stands under its headline, a number in the middle of its room.
      let y =
        words.y +
        (f && !below
          ? Math.max(0, (words.h - head - shown.length * line) / 2)
          : 0);
      if (picture) drawArt(ui, picture, f!.art!, color);
      if (f) {
        drawText(ui, f.value, words.x, y, { size, color, width: words.w });
        y += size + 2;
        if (f.label) write([f.label], words.x, y, words.w);
        y += label;
        if (f.share !== undefined)
          ui.bar({ x: words.x, y: y + 3, w: words.w, h: 11 }, f.share, color);
        y += bar + 6;
      }
      write(shown, words.x, y, words.w);
    },
    /** What the sentence has left, on as many pages as it takes. */
    more(on: Rect): Leaf[] {
      const left = said.slice(room).join(" "),
        rest = left ? ui.wrap(left, on.w, LETTER, "label") : [],
        each = Math.max(1, Math.floor(on.h / line));
      return Array.from(
        { length: Math.ceil(rest.length / each) },
        (_, n) => () =>
          write(
            rest.slice(n * each, (n + 1) * each).map((part) => part.trimEnd()),
            ...([on.x, on.y, on.w] as const),
          ),
      );
    },
  };
}

function drawKeys(
  ui: CanvasUI,
  r: Rect,
  sheet: ScreenSheet,
  upright: boolean,
  at: {
    page: number;
    pages: number;
    turn: (page: number) => void;
    separate: boolean;
    needed: number[];
    wrap: boolean;
  },
) {
  const keys = sheet.keys ?? [],
    end = r.y + r.h - KEY_H;
  const key = (k: ScreenKeyButton, box: Rect) => {
    const size = LARGE - 2,
      width = textWidth(ui, k.label, size),
      icon = width + size + 2 + KEY_AIR <= box.w ? k.icon : undefined;
    drawButton(ui, "key-" + k.id, k.label, box, k.run, {
      ...{ variant: k.variant ?? "secondary", icon },
      ...{
        disabled: k.disabled,
        pending: k.pending,
        fontSize: width + 26 > box.w ? LETTER : size,
      },
      description: k.label,
    });
  };
  let left = r.x,
    right = r.x + r.w;
  if (sheet.back) {
    const w = at.pages < 2 ? (upright ? r.w : 92) : r.w < 300 ? 72 : 92;
    key(
      { id: "back", label: "Back", icon: "chevron-left", run: sheet.back },
      { x: left, y: end, w, h: KEY_H },
    );
    left += w + GAP;
  }
  if (at.pages > 1) {
    const step = r.w < 210 ? 42 : 46;
    const turn = (id: string, by: number, x: number) =>
      drawButton(
        ui,
        "key-" + id,
        "",
        { x, y: end, w: step, h: KEY_H },
        () => at.turn(at.page + by),
        {
          icon: by < 0 ? "arrow-left" : "arrow-right",
          disabled: by < 0 ? !at.page : at.page + 1 >= at.pages,
          description: by < 0 ? "Page before" : "Next page",
        },
      );
    // Between the keys of a narrow glass there is no room for the count.
    const count =
        (r.w < 300 && keys.length && !upright) ||
        right - left <
          step * 2 + 16 + textWidth(ui, `${at.page + 1}/${at.pages}`, LARGE)
          ? ""
          : `${at.page + 1}/${at.pages}`,
      w = count ? textWidth(ui, count, LARGE) : -8;
    turn("next", 1, right - step);
    drawText(ui, count, right - step - 8 - w, end + (KEY_H - LARGE) / 2, {
      ...{ size: LARGE, color: palette.text },
    });
    turn("before", -1, right - step - 16 - w - step);
    right -= step * 2 + 16 + w + GAP;
  }
  if (sheet.note && !keys.length) {
    const w = textWidth(ui, sheet.note, LETTER);
    if (w <= right - left)
      drawText(
        ui,
        sheet.note,
        Math.min(left + 4, right - w),
        end + (KEY_H - LETTER) / 2,
        {
          ...{ size: LETTER, color: palette.gold },
        },
      );
  }
  if (!keys.length) return;
  if (upright) {
    keys.forEach((k, i) =>
      key(k, {
        ...{ x: r.x, w: r.w, h: KEY_H },
        y:
          end -
          (keys.length -
            i -
            (sheet.back || sheet.note || at.pages > 1 ? 0 : 1)) *
            (KEY_H + GAP),
      }),
    );
    return;
  }
  if (at.separate) {
    left = r.x;
    right = r.x + r.w;
  }
  const drawRow = (start: number, count: number, y: number) => {
    const widths = at.needed.slice(start, start + count);
    const space = right - left - GAP * (count - 1);
    const extra = (space - widths.reduce((n, w) => n + w, 0)) / count;
    let x = right;
    for (let i = count - 1; i >= 0; i--) {
      const w = Math.min(
        230,
        Math.max(...widths) * count <= space
          ? space / count
          : widths[i]! + extra,
      );
      x -= w;
      key(keys[start + i]!, { x, y, w, h: KEY_H });
      x -= GAP;
    }
  };
  const y = at.separate ? end - KEY_H - GAP : end;
  if (at.wrap) {
    drawRow(0, keys.length - 1, y - KEY_H - GAP);
    drawRow(keys.length - 1, 1, y);
  } else drawRow(0, keys.length, y);
}
