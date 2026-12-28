/**
 * The one place for what the game says without being asked, at the helm and on foot: a line at the top
 * edge, one message at a time. A press sends it away. What still matters then (a pirate, a ship without
 * air) folds into its sign in the same row, and a press on that opens it again. Nothing of it stands in
 * the middle of the picture.
 */
import { drawPlate } from "./kit/display/hud";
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
  /** Folded away, and still true. */
  readonly signs: readonly Message[];
  /** When the line is over. */
  readonly until?: number;
}

/** Remembers what was said and what the player sent away. Read it on every paint. */
export function createMessageMemory() {
  const entries = new Map<string, Entry>();
  let current: string | undefined,
    readAt = 0;
  return {
    /** `hushed`: something else has the place for now. */
    read(
      messages: readonly Message[],
      now: number,
      hushed = false,
    ): MessagesShown {
      const before = current && entries.get(current);
      if (before) before.shownMs += now - readAt;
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
          (id === current || now - entry.since < WAITS_MS)
        )
          live.add(entry);
        else if (now - entry.seen > knownS * 1000) entries.delete(id);
      }
      const left = [...live].filter((entry) => !entry.gone && !over(entry)),
        rank = ({ message }: Entry) => message.rank ?? 1,
        [first] = hushed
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
                  Number(b.message.id === current) -
                    Number(a.message.id === current) ||
                  a.since - b.since,
              );
      current = first?.message.id;
      return {
        line: first?.message,
        signs: left.filter((e) => e.folded).map((e) => e.message),
        until:
          first?.message.seconds === undefined
            ? undefined
            : now + first.message.seconds * 1000 - first.shownMs,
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
  now = performance.now(),
) {
  const shown = memory(ui).read(messages, now, hushed);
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
  drawPlate(ui, r, { accent: color });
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

/** Of a message that was folded: its sign. */
export function drawMessageSign(ui: CanvasUI, at: Rect, m: Message): Rect {
  const id = "message-sign-" + m.id,
    color = toneOf(m),
    lit = litOn(ui, id);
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
