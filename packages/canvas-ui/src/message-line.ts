/**
 * The one place for what the game says without being asked, at the helm and on foot: a column at the
 * bottom right, three at most, the newest last. With touch the thumbs have that corner: there it is one
 * line at the top edge. A press sends a message away. What still matters then (a pirate, a ship without
 * air) folds into its sign, and a press on that opens it again. Nothing of it stands in the middle of
 * the picture.
 */
import { drawPlate, drawShade } from "./kit/display/hud";
import { drawIcon, type KitIcon } from "./kit/display/icon";
import {
  drawStripCell,
  drawStripRule,
  stripCellWidth,
  type StripCell,
} from "./kit/display/strip";
import { alpha, clampLines, drawText, textWidth } from "./kit/display/text";
import { local } from "./kit/overlays/parts";
import { drawTooltip } from "./kit/overlays/popover";
import type { Rect } from "./layout";
import { palette, type CanvasUI } from "./toolkit";

export type MessageTone = "news" | "good" | "warning" | "danger";
export interface Message {
  /** Another one is news, also with the same words. */
  readonly id: string;
  readonly icon: KitIcon;
  readonly tone?: MessageTone;
  readonly title?: string;
  /** Few words: what to do first. */
  readonly text?: string;
  /** All that there is to say, for the tooltip. */
  readonly advice?: string;
  /** 0 a tip, 1 news (as without it), 2 it presses, 3 it cannot wait. A higher one breaks in. */
  readonly rank?: 0 | 1 | 2 | 3;
  /** What the player has just asked for did not work: that comes before everything. */
  readonly answer?: boolean;
  /** So long it is in sight. Without it: as long as it is true. */
  readonly seconds?: number;
  /** It has happened: it waits for its turn, also when its source says no more. */
  readonly event?: boolean;
  /** Sent away it stays as a sign, because it is still true and matters. */
  readonly folds?: boolean;
  /** Whoever heard it does not hear it again within this time after it was over (s). */
  readonly knownS?: number;
  readonly action?: {
    readonly id: string;
    readonly label: string;
    readonly note?: string;
    readonly run: () => void;
  };
  /** Its source keeps book of who sent it away. */
  readonly hide?: () => void;
}
/** An event that finds no turn in this time is no news any more. */
const WAITS_MS = 20_000;
interface Entry {
  message: Message;
  readonly since: number;
  seen: number;
  shownMs: number;
  folded?: boolean;
  gone?: boolean;
}
export interface MessagesShown {
  readonly line?: Message;
  /** As many as there is room for, the newest last. */
  readonly lines: readonly Message[];
  /** Folded away, and still true. */
  readonly signs: readonly Message[];
  /** When the line is over. */
  readonly until?: number;
}

/** Remembers what was said and what the player sent away. Read it on every paint. */
export function createMessageMemory() {
  const entries = new Map<string, Entry>();
  let current: readonly string[] = [],
    readAt = 0;
  return {
    /** `hushed`: something else has the place for now. `most`: so many at a time. */
    read(
      messages: readonly Message[],
      now: number,
      hushed = false,
      most = 1,
    ): MessagesShown {
      for (const id of current) {
        const before = entries.get(id);
        if (before) before.shownMs += now - readAt;
      }
      readAt = now;
      const live = new Set<Entry>();
      for (const message of messages) {
        let entry = entries.get(message.id);
        if (!entry)
          entries.set(
            message.id,
            (entry = { message, since: now, seen: now, shownMs: 0 }),
          );
        entry.message = message;
        entry.seen = now;
        live.add(entry);
      }
      const over = ({ message, shownMs }: Entry) =>
        message.seconds !== undefined && shownMs >= message.seconds * 1000;
      for (const [id, entry] of entries) {
        if (live.has(entry)) continue;
        const { event, knownS = 1 } = entry.message;
        if (
          event &&
          !entry.gone &&
          !over(entry) &&
          (current.includes(id) || now - entry.since < WAITS_MS)
        )
          live.add(entry);
        else if (now - entry.seen > knownS * 1000) entries.delete(id);
      }
      const left = [...live].filter((entry) => !entry.gone && !over(entry)),
        rank = ({ message }: Entry) => message.rank ?? 1,
        shown = hushed
          ? []
          : left
              .filter((entry) => !entry.folded)
              .sort(
                (a, b) =>
                  Number(!!b.message.answer) - Number(!!a.message.answer) ||
                  rank(b) - rank(a) ||
                  // What passes comes before what stays, and nobody is cut short.
                  Number(b.message.seconds !== undefined) -
                    Number(a.message.seconds !== undefined) ||
                  Number(current.includes(b.message.id)) -
                    Number(current.includes(a.message.id)) ||
                  a.since - b.since,
              )
              .slice(0, most),
        ends = shown.flatMap(({ message, shownMs }) =>
          message.seconds === undefined
            ? []
            : [now + message.seconds * 1000 - shownMs],
        );
      // Whoever stands keeps the place, and the next one comes under it.
      const stood = (e: Entry) => {
          const i = current.indexOf(e.message.id);
          return i < 0 ? most : i;
        },
        lines = [...shown]
          .sort((a, b) => stood(a) - stood(b) || a.since - b.since)
          .map((e) => e.message);
      current = lines.map((m) => m.id);
      return {
        line: shown[0]?.message,
        lines,
        signs: left.filter((e) => e.folded).map((e) => e.message),
        until: ends.length ? Math.min(...ends) : undefined,
      };
    },
    /** A press on the line. */
    dismiss(id: string) {
      const entry = entries.get(id);
      if (!entry) return;
      const { folds, hide } = entry.message;
      if (folds) entry.folded = true;
      else if (!hide) entry.gone = true;
      hide?.();
    },
    /** A press on the sign. */
    unfold(id: string) {
      const entry = entries.get(id);
      if (entry) entry.folded = false;
    },
  };
}
const memory = (ui: CanvasUI) => local(ui, "messages", createMessageMemory);
/** What to show now. A line that ends asks for its own last paint. */
export function messagesShown(
  ui: CanvasUI,
  messages: readonly Message[],
  hushed = false,
  most = 1,
  now = performance.now(),
) {
  const shown = memory(ui).read(messages, now, hushed, most);
  if (shown.until !== undefined) ui.wake(Math.max(50, shown.until - now));
  return shown;
}

export const MESSAGE_LINE = "message-line";
const LINE_H = 34,
  WIDEST = 620,
  /** Of a line that needs more than one row. */
  NARROW = 420,
  /** Room for the cross at the end. */
  CLOSE = 24;
const TONE = {
  news: palette.blue,
  good: palette.green,
  warning: palette.gold,
  danger: palette.red,
} as const satisfies Record<MessageTone, string>;
const toneOf = ({ tone = "news" }: Message) => TONE[tone];
const litOn = (ui: CanvasUI, id: string) =>
  ui.hover === id || (ui.keyboard && ui.focus === id);
const actionCell = ({ action }: Message): StripCell | undefined =>
  action && {
    ...{ id: action.id, label: action.label, text: action.label },
    ...{ note: action.note, action: action.run },
  };
const actionWidth = (ui: CanvasUI, m: Message) => {
  const cell = actionCell(m);
  return cell ? stripCellWidth(ui, cell) + 14 : 0;
};
/** What the line needs to say it all in one row. */
export const messageWidth = (ui: CanvasUI, m: Message) =>
  Math.ceil(
    (m.title ? textWidth(ui, m.title, 15) + (m.text ? 12 : 0) : 0) +
      (m.text ? textWidth(ui, m.text, 14) : 0) +
      50 +
      CLOSE +
      actionWidth(ui, m),
  );

/** All of it in words, for who does not see the plate. */
export const saidOf = (m: Message, press: string) =>
  [m.title, m.advice ?? m.text, `Press to ${press}`]
    .filter(Boolean)
    .map((part) => part!.replace(/\.$/, ""))
    .join(". ");

export interface LineOptions {
  /** Without it the line is only a picture. */
  readonly hide?: () => void;
  readonly id?: string;
  /** Its width when it needs more than one row. */
  readonly narrow?: number;
  /** Rows of text under the title. */
  readonly rows?: number;
  /** What a press does, for a screen reader. */
  readonly press?: string;
}
/** One row in the middle of `at`. Without room for it the words stand under the title. */
export function drawMessageLine(
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  m: Message,
  {
    hide,
    id = MESSAGE_LINE,
    narrow = NARROW,
    rows = 3,
    press = "hide",
  }: LineOptions = {},
): Rect {
  const most = Math.min(WIDEST, at.w),
    one = messageWidth(ui, m),
    row = one <= most,
    w = row ? one : Math.min(most, narrow),
    cell = actionCell(m),
    act = actionWidth(ui, m),
    touch = ui.pointerType === "touch",
    head = cell && touch ? 44 : LINE_H,
    // Without a title the words begin beside the sign.
    first = !m.title && !row && m.text,
    indent = m.title ? 14 : 36,
    lines =
      row || !m.text
        ? []
        : clampLines(
            ui,
            m.text,
            w - indent - (m.title ? 14 : 12 + CLOSE + act),
            rows,
            14,
          ).lines,
    r = {
      ...{ x: Math.round(at.x + (at.w - w) / 2), y: at.y, w },
      h: row
        ? head
        : first
          ? Math.max(head, 16 + 18 * lines.length)
          : head + 18 * lines.length,
    },
    middle = r.y + head / 2,
    color = toneOf(m),
    room = w - 48 - CLOSE - act;
  if (ui.bare) drawShade(ui, r, 0.65);
  else drawPlate(ui, r, { accent: color });
  drawIcon(ui, { x: r.x + 12, y: middle - 9, w: 18, h: 18 }, m.icon, {
    color,
  });
  const used = m.title
    ? drawText(ui, m.title, r.x + 36, middle - 9, {
        ...{ size: 15, color, width: room, least: 13 },
      }) + 12
    : 0;
  if (row && m.text)
    drawText(ui, m.text, r.x + 36 + used, middle - 8, { size: 14 });
  lines.forEach((line, i) =>
    drawText(
      ui,
      line.trimEnd(),
      r.x + indent,
      (first ? r.y + 9 : r.y + head - 6) + 18 * i,
      { size: 14, width: w - indent - 12 },
    ),
  );
  if (hide) {
    drawIcon(ui, { x: r.x + w - 26, y: middle - 7, w: 14, h: 14 }, "close", {
      color:
        litOn(ui, id) || litOn(ui, id + "-close")
          ? palette.text
          : palette.muted,
    });
    const box = touch && r.h < 44 ? { ...r, y: r.y - 5, h: r.h + 10 } : r,
      label = saidOf(m, press);
    ui.hits.push({
      ...{ id, label, action: hide },
      rect: cell ? { ...box, w: w - act - CLOSE } : box,
    });
    // The action stands between the words and the cross.
    if (cell)
      ui.hits.push({
        ...{ id: id + "-close", action: hide },
        label: press === "fold" ? "Fold" : "Hide",
        rect: { ...box, x: r.x + w - CLOSE - 3, w: CLOSE + 3 },
      });
    if (m.advice && (m.advice !== m.text || lines.length > rows - 1))
      drawTooltip(
        ui,
        id,
        { title: m.title ?? "", text: m.advice },
        { side: "bottom", align: "centre" },
      );
  }
  if (cell) {
    drawStripRule(ui, r.x + w - CLOSE - act, middle - 9, 18);
    drawStripCell(
      ui,
      {
        ...{ x: r.x + w - CLOSE - act + 4, y: r.y + 2 },
        ...{ w: act - 8, h: head - 4 },
      },
      cell,
    );
  }
  return r;
}
/** The line with its book: a press sends it away. */
export const drawMessage = (
  ui: CanvasUI,
  at: Pick<Rect, "x" | "y" | "w">,
  m: Message,
  options: LineOptions = {},
) =>
  drawMessageLine(ui, at, m, {
    ...options,
    press: m.folds ? "fold" : "hide",
    hide: () => {
      memory(ui).dismiss(m.id);
      ui.invalidate();
    },
  });

/** One message of the column at the bottom right: its sign at the edge, the words before it, no frame.
 * It ends above `bottom`. A press sends it away, or folds it. */
export function drawMessageRow(
  ui: CanvasUI,
  { right, bottom, w }: { right: number; bottom: number; w: number },
  m: Message,
  {
    id = "message:" + m.id,
    press = m.folds ? "fold" : "hide",
    hide = () => {
      memory(ui).dismiss(m.id);
      ui.invalidate();
    },
    clock,
  }: {
    readonly id?: string;
    readonly press?: string;
    readonly hide?: (() => void) | false;
    /** Runs out or fills: `part` of the ring is lit. In it stands `text`, or what `sign` draws. */
    readonly clock?: {
      readonly part: number;
      readonly text?: string;
      readonly sign?: (x: number, y: number) => void;
    };
  } = {},
): Rect {
  const c = ui.ctx,
    color = toneOf(m),
    touch = ui.pointerType === "touch",
    cell = actionCell(m),
    act = cell ? stripCellWidth(ui, cell) + 4 : 0,
    actH = touch ? 40 : 28,
    ring = clock ? 21 : 15,
    room = w - 2 * ring - 12,
    said = m.text
      ? clampLines(ui, m.text, room, 2, m.title ? 14 : 15).lines
      : [],
    words = (m.title ? 20 : 0) + said.length * 18,
    h = Math.max(2 * ring + 4, words) + (cell ? actH + 6 : 0),
    r = { x: right - w, y: bottom - h, w, h },
    edge = right - 2 * ring - 12,
    y = r.y + Math.max(0, (2 * ring + 4 - words) / 2),
    lit = hide && litOn(ui, id);
  const used = Math.max(
    m.title ? Math.min(room, textWidth(ui, m.title, 16)) : 0,
    ...said.map((line) => textWidth(ui, line.trimEnd(), m.title ? 14 : 15)),
    act,
  );
  drawShade(ui, { ...r, x: edge - used, w: right - edge + used }, 0.9);
  c.save();
  c.lineWidth = m.tone === "danger" || clock ? 3 : 1.75;
  c.strokeStyle = alpha(color, clock ? 0.28 : 0.9);
  c.beginPath();
  c.arc(right - ring - 1, r.y + ring + 2, ring, 0, Math.PI * 2);
  c.stroke();
  if (clock) {
    c.strokeStyle = color;
    c.beginPath();
    c.arc(
      ...([right - ring - 1, r.y + ring + 2, ring, -Math.PI / 2] as const),
      -Math.PI / 2 + Math.max(0, Math.min(1, clock.part)) * Math.PI * 2,
    );
    c.stroke();
  }
  c.restore();
  if (clock?.sign) clock.sign(right - ring - 1, r.y + ring + 2);
  else if (clock?.text)
    drawText(ui, clock.text, right - ring - 1, r.y + ring - 8, {
      ...{ size: 20, align: "center", color },
    });
  else
    drawIcon(
      ui,
      { x: right - ring - 9, y: r.y + ring - 6, w: 16, h: 16 },
      // What a press does, for whoever is about to press.
      lit ? "close" : m.icon,
      { color: lit ? palette.text : color },
    );
  if (m.title)
    drawText(ui, m.title, edge, y, {
      ...{ size: 16, color, align: "right", width: room, least: 13 },
    });
  said.forEach((line, i) =>
    drawText(ui, line.trimEnd(), edge, y + (m.title ? 20 : 0) + 18 * i, {
      ...{ size: m.title ? 14 : 15, align: "right", width: room },
    }),
  );
  const left = edge - used;
  if (hide) {
    ui.hits.push({
      ...{ id, label: saidOf(m, press), action: hide },
      rect: {
        ...{ x: left, y: r.y, w: right - left },
        h: h - (cell ? actH + 6 : 0),
      },
    });
    if (m.advice && m.advice !== m.text)
      drawTooltip(
        ui,
        id,
        { title: m.title ?? "", text: m.advice },
        { side: "top", align: "end" },
      );
  }
  if (cell)
    drawStripCell(
      ui,
      { x: edge - act, y: bottom - actH, w: act, h: actH },
      cell,
    );
  return { ...r, x: left, w: right - left };
}

/** What was folded away and still holds: a ring with its sign at the end of the column, with a word
 * where one is given. Ends at `right`. */
export function drawMessageRing(
  ui: CanvasUI,
  { right, bottom }: { right: number; bottom: number },
  m: Pick<Message, "icon" | "tone" | "title" | "text" | "advice">,
  {
    id,
    word,
    press,
    action,
  }: {
    readonly id: string;
    readonly word?: string;
    readonly press: string;
    readonly action: () => void;
  },
): Rect {
  const c = ui.ctx,
    color = toneOf(m as Message),
    lit = litOn(ui, id),
    h = ui.pointerType === "touch" ? 44 : 30,
    text = word ? textWidth(ui, word, 14) + 8 : 0,
    r = { x: right - 30 - text, y: bottom - h, w: 30 + text, h },
    y = r.y + h / 2;
  drawShade(ui, { ...r, x: r.x - 16, w: r.w + 16 }, 0.9);
  c.save();
  c.strokeStyle = alpha(color, lit ? 1 : 0.6);
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(right - 15, y, 13, 0, Math.PI * 2);
  c.stroke();
  c.restore();
  drawIcon(
    ui,
    { x: right - 23, y: y - 8, w: 16, h: 16 },
    lit && press === "hide" ? "close" : m.icon,
    { color },
  );
  if (word)
    drawText(ui, word, right - 38, y - 8, {
      ...{ size: 14, align: "right" },
      color: lit ? color : palette.text,
    });
  ui.hits.push({ id, rect: r, label: saidOf(m as Message, press), action });
  drawTooltip(
    ui,
    id,
    { title: m.title ?? "", text: m.advice ?? m.text ?? "" },
    { side: "top", align: "end" },
  );
  return r;
}
export const unfoldMessage = (ui: CanvasUI, { id }: Message) => {
  memory(ui).unfold(id);
  ui.invalidate();
};

/** Of a message that was folded: its sign. */
export function drawMessageSign(ui: CanvasUI, at: Rect, m: Message): Rect {
  const id = "message-sign-" + m.id,
    color = toneOf(m),
    lit = litOn(ui, id);
  if (ui.bare) drawShade(ui, at, 0.55);
  else
    drawPlate(ui, at, { accent: alpha(color, lit ? 1 : 0.55), opacity: 0.8 });
  drawIcon(
    ui,
    { x: at.x + at.w / 2 - 9, y: at.y + at.h / 2 - 9, w: 18, h: 18 },
    m.icon,
    { color },
  );
  ui.hits.push({
    id,
    rect: at,
    label: saidOf(m, "open"),
    action: () => {
      memory(ui).unfold(m.id);
      ui.invalidate();
    },
  });
  drawTooltip(
    ui,
    id,
    { title: m.title ?? "", text: m.advice ?? m.text ?? "" },
    { side: "bottom", align: "start" },
  );
  return at;
}
