import type { Rect } from "../../layout";
import type { CanvasUI } from "../../toolkit";
import { clamp, isEnter, targetSize } from "./interaction";
import type { RowAction } from "./list-row";
import {
  alpha,
  boxText,
  colors,
  drawBadge,
  drawGlyph,
  drawGlyphButton,
  drawIconTile,
  drawItemSurface,
  drawLines,
  drawSpinner,
  fontKey,
  framePath,
  hairline,
  selectedFill,
  textWidth,
  toneColor,
  wrapLines,
  type CollectionStatus,
  type DataIcon,
  type DataTone,
} from "./paint";
import { ageText, clockText, dayOf, dayText } from "./time-text";
import { createVirtualList } from "./virtual-list";

export interface MessageAuthor {
  readonly id: string;
  readonly name: string;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
}
export interface ThreadMessage {
  readonly id: string;
  readonly author: MessageAuthor;
  readonly text: string;
  readonly at: number;
  /** Sent by the player. */
  readonly own?: boolean;
  /** Ship or system notice, centred without a bubble. */
  readonly notice?: boolean;
  readonly state?: "sending" | "sent" | "read" | "failed";
  /** Why it was not sent. */
  readonly error?: string;
  /** Message this one answers. Comments nest one level under it. */
  readonly replyTo?: string;
  readonly badge?: string;
  /** Extra controls for this message, such as delete. */
  readonly actions?: readonly RowAction[];
}
export interface MessageThreadProps {
  /** Oldest first. Pass a new array when it changes. */
  readonly messages: readonly ThreadMessage[];
  /** Chat bubbles, or comments with replies under each. */
  readonly variant?: "chat" | "comments";
  /** Without this the thread is read-only. */
  readonly onSend?: (text: string, replyTo?: string) => void;
  /** Why sending is refused right now. */
  readonly sendDisabled?: string;
  readonly placeholder?: string;
  readonly onRetry?: (message: ThreadMessage) => void;
  readonly onDiscard?: (message: ThreadMessage) => void;
  readonly replies?: boolean;
  /** First message the player has not read. */
  readonly unreadFrom?: string;
  /** Names of people writing now. */
  readonly typing?: readonly string[];
  readonly onStartReached?: () => void;
  readonly loadingEarlier?: boolean;
  readonly status?: CollectionStatus;
  readonly now?: number;
  readonly maxLength?: number;
}

type Row =
  | { readonly kind: "day" | "unread"; readonly key: string; label: string }
  | {
      readonly kind: "message";
      readonly key: string;
      readonly m: ThreadMessage;
      /** Starts a run by one author, so it shows who. */
      readonly lead: boolean;
      readonly end: boolean;
      readonly depth: 0 | 1;
    };
const RUN = 5 * 60_000;

export function threadRows(
  messages: readonly ThreadMessage[],
  variant: "chat" | "comments",
  now: number,
  unreadFrom?: string,
): Row[] {
  const rows: Row[] = [];
  if (variant === "comments") {
    const known = new Set(messages.map((m) => m.id));
    const children = new Map<string, ThreadMessage[]>();
    const top: ThreadMessage[] = [];
    for (const m of messages)
      if (m.replyTo && known.has(m.replyTo)) {
        const list = children.get(m.replyTo);
        if (list) list.push(m);
        else children.set(m.replyTo, [m]);
      } else top.push(m);
    const add = (m: ThreadMessage, depth: 0 | 1) => {
      rows.push({
        kind: "message",
        key: m.id,
        m,
        lead: true,
        end: true,
        depth,
      });
      // A reply to a reply joins the same level.
      for (const child of children.get(m.id) ?? []) add(child, 1);
    };
    for (const m of top) add(m, 0);
    return rows;
  }
  let day = NaN;
  messages.forEach((m, i) => {
    const d = dayOf(m.at);
    if (d !== day) {
      day = d;
      rows.push({ kind: "day", key: `day-${d}`, label: dayText(m.at, now) });
    }
    const unread = m.id === unreadFrom;
    if (unread) rows.push({ kind: "unread", key: "unread", label: "New" });
    const joins = (a?: ThreadMessage, b?: ThreadMessage) =>
      !!a &&
      !!b &&
      !a.notice &&
      !b.notice &&
      a.author.id === b.author.id &&
      b.at - a.at < RUN &&
      dayOf(a.at) === dayOf(b.at);
    rows.push({
      kind: "message",
      key: m.id,
      m,
      lead: unread || !joins(messages[i - 1], m),
      end: !joins(m, messages[i + 1]) || messages[i + 1]?.id === unreadFrom,
      depth: 0,
    });
  });
  return rows;
}

const AVATAR = 32,
  LINE = 20;

/** A conversation with a composer. It opens at the newest message, stays there
 * while at the end, and holds its place when earlier messages load. */
export function createMessageThread(
  ui: CanvasUI,
  id: string,
  options: {
    label: string;
    anchor?: "start" | "end";
    reducedMotion?: () => boolean;
  },
) {
  const list = createVirtualList<Row>(ui, id, {
    label: options.label,
    reducedMotion: options.reducedMotion,
    anchor: options.anchor ?? "end",
    keepPlace: "always",
  });
  const inputId = `${id}-composer`;
  let draft = "",
    replying: string | undefined,
    askedAt = "";
  let built:
    | {
        messages: unknown;
        variant: string;
        unread: unknown;
        day: number;
        rows: Row[];
        byId: Map<string, ThreadMessage>;
      }
    | undefined;
  /** Last message seen at the end, for the count of later ones. */
  let seenLast: string | undefined;

  const left = (chat: boolean, depth: number) =>
    AVATAR + 14 + (chat ? 0 : depth * 30);
  const quote = (m: ThreadMessage, chat: boolean) =>
    chat && m.replyTo ? built?.byId.get(m.replyTo) : undefined;
  /** Shared by layout and paint, so they cannot disagree. */
  const shape = (
    row: Extract<Row, { kind: "message" }>,
    width: number,
    chat: boolean,
  ) => {
    const { m } = row;
    if (m.notice) {
      const lines = wrapLines(ui, m.text, width - 60, 13, "body");
      return { lines, h: lines.length * 18 + 10, bubbleW: 0, bubbleH: 0 };
    }
    const max = chat
      ? Math.min(520, (width - AVATAR - 14) * 0.86)
      : width - left(false, row.depth) - 8;
    const lines = wrapLines(ui, m.text, max - (chat ? 24 : 0), 15, "body");
    const q = quote(m, chat);
    const name = row.lead && (!chat || !m.own) ? 20 : 0;
    const foot = m.state === "failed" ? targetSize(ui, 28) + 6 : 0;
    const bubbleH = lines.length * LINE + (chat ? 14 : 2) + (q ? 24 : 0);
    let bubbleW = 0;
    if (chat) {
      for (const line of lines)
        bubbleW = Math.max(bubbleW, textWidth(ui, line, 15, "body"));
      if (q)
        bubbleW = Math.max(
          bubbleW,
          Math.min(
            max - 24,
            textWidth(ui, `${q.author.name}: ${q.text}`, 12) + 10,
          ),
        );
      bubbleW = Math.min(max, bubbleW + 25);
    }
    return {
      lines,
      bubbleW,
      bubbleH,
      name,
      foot,
      h: name + bubbleH + foot + (row.end ? 12 : 4),
    };
  };
  const send = (p: MessageThreadProps) => {
    const text = draft.trim();
    if (!text || p.sendDisabled || !p.onSend) return;
    p.onSend(text, replying);
    draft = "";
    replying = undefined;
    list.area.toEnd();
    ui.invalidate();
  };

  function drawMessage(
    row: Extract<Row, { kind: "message" }>,
    at: Rect,
    p: MessageThreadProps,
    state: { hovered?: boolean; focused?: boolean },
    chat: boolean,
    now: number,
  ) {
    const { m } = row,
      c = ui.ctx,
      s = shape(row, at.w, chat),
      rowId = `${id}:${m.id}`;
    if (m.notice) {
      s.lines.forEach((line, i) =>
        boxText(
          ui,
          line,
          { x: at.x + 30, y: at.y + 4 + i * 18, w: at.w - 60, h: 16 },
          13,
          colors.textMuted,
          "center",
          "body",
        ),
      );
      if (state.focused) drawItemSurface(ui, at, { focused: true });
      return;
    }
    const own = chat && !!m.own;
    let y = at.y;
    const x0 = at.x + left(chat, row.depth);
    if (row.lead && !own) {
      const size = chat || !row.depth ? AVATAR : 26;
      const tile = { x: x0 - size - 10, y: y + 1, w: size, h: size };
      if (m.author.icon)
        drawIconTile(
          ui,
          tile,
          m.author.icon,
          toneColor(m.author.tone ?? "primary"),
        );
      else {
        drawIconTile(ui, tile, () => {}, toneColor(m.author.tone ?? "primary"));
        boxText(
          ui,
          initials(m.author.name),
          tile,
          14,
          toneColor(m.author.tone ?? "primary"),
          "center",
        );
      }
      const nameW = Math.min(
        textWidth(ui, m.author.name, 14),
        (at.x + at.w - x0) * 0.5,
      );
      ui.text(
        m.author.name,
        x0,
        y + 1,
        14,
        toneColor(m.author.tone ?? "primary"),
        nameW + 1,
      );
      let tx = x0 + nameW + 8;
      if (m.badge)
        tx +=
          drawBadge(
            ui,
            tx,
            y,
            { label: m.badge },
            { h: 17, max: Math.max(0, at.x + at.w - tx - 60) },
          ) + 8;
      if (m.state === "sending") drawSpinner(ui, tx, y + 1, 13);
      else if (m.state !== "failed")
        ui.text(
          chat ? clockText(m.at) : ageText(m.at, now),
          tx,
          y + 2,
          12,
          colors.textMuted,
          Math.max(0, at.x + at.w - tx),
        );
      y += 20;
    }
    const failed = m.state === "failed";
    const box = {
      x: own ? at.x + at.w - s.bubbleW - 4 : x0,
      y,
      w: chat ? s.bubbleW : at.x + at.w - x0 - 4,
      h: s.bubbleH,
    };
    let ty = y;
    if (chat) {
      c.save();
      framePath(ui, box, 0.5, 7);
      c.fillStyle = own ? selectedFill : alpha(colors.raised, 0.75);
      if (m.state === "sending") c.globalAlpha = 0.6;
      c.fill();
      c.strokeStyle = failed
        ? colors.danger
        : own
          ? alpha(colors.primary, 0.55)
          : alpha(colors.border, 0.55);
      c.lineWidth = 1;
      c.stroke();
      c.restore();
      ty += 8;
      const q = quote(m, chat);
      if (q) {
        c.fillStyle = colors.primary;
        c.fillRect(box.x + 11, ty, 2, 16);
        ui.text(
          `${q.author.name}: ${q.text.replaceAll("\n", " ")}`,
          box.x + 18,
          ty + 1,
          12,
          colors.textSecondary,
          box.w - 30,
        );
        ty += 24;
      }
    }
    drawLines(
      ui,
      s.lines,
      box.x + (chat ? 12 : 0),
      ty,
      box.w - (chat ? 22 : 0),
      15,
      m.state === "sending" ? colors.textSecondary : colors.text,
      "body",
      LINE,
    );
    if (state.focused)
      drawItemSurface(
        ui,
        chat ? { x: box.x - 3, y: box.y - 3, w: box.w + 6, h: box.h + 6 } : at,
        { focused: true },
      );
    if (own && row.end && m.state !== "failed") {
      const text =
        m.state === "read"
          ? `Read ${clockText(m.at)}`
          : m.state === "sending"
            ? "Sending"
            : clockText(m.at);
      const w = Math.min(box.x - at.x - 8, textWidth(ui, text, 12));
      if (w > 20)
        boxText(
          ui,
          text,
          { x: box.x - w - 8, y: box.y + box.h - 18, w, h: 14 },
          12,
          colors.textMuted,
          "end",
        );
    }
    if (failed) {
      const h = targetSize(ui, 28),
        fy = box.y + box.h + 4;
      const start = own ? at.x + 4 : x0,
        buttons = (p.onRetry ? 64 : 0) + (p.onDiscard ? 78 : 0);
      const right = at.x + at.w - 4;
      drawGlyph(
        ui,
        { x: Math.max(start, right - buttons - 190), y: fy, w: 14, h },
        "warning",
        colors.danger,
      );
      const tx = Math.max(start, right - buttons - 190) + 20;
      boxText(
        ui,
        m.error ?? "Not sent",
        { x: tx, y: fy, w: right - buttons - tx - 6, h },
        13,
        colors.danger,
      );
      let bx = right - buttons;
      if (p.onRetry) {
        ui.button(
          `${rowId}/retry`,
          "Retry",
          { x: bx, y: fy, w: 60, h },
          () => p.onRetry!(m),
          { variant: "secondary" },
        );
        bx += 64;
      }
      if (p.onDiscard)
        ui.button(
          `${rowId}/discard`,
          "Discard",
          { x: bx, y: fy, w: 76, h },
          () => p.onDiscard!(m),
          { variant: "ghost" },
        );
      return;
    }
    // Reply and other actions appear beside the message in use.
    const used =
      state.hovered || state.focused || ui.focus.startsWith(`${rowId}/`);
    const actions: RowAction[] = [...(m.actions ?? [])];
    if (p.replies && p.onSend)
      actions.unshift({
        id: "reply",
        glyph: "reply",
        label: "Reply",
        run: () => {
          replying = m.id;
          ui.focus = inputId;
          ui.keyboard = true;
        },
      });
    if (!used || !actions.length) return;
    const size = targetSize(ui, 26);
    const total = actions.length * size;
    let ax = chat
      ? own
        ? box.x - total - 6 - (row.end ? 44 : 0)
        : box.x + box.w + 6
      : at.x + at.w - total - 4;
    ax = clamp(ax, at.x, at.x + at.w - total);
    actions.forEach((action, i) =>
      drawGlyphButton(
        ui,
        `${rowId}/${action.id}`,
        action.glyph,
        `${action.label}, ${m.author.name}`,
        {
          x: ax + i * size,
          y: chat ? box.y + 3 : at.y,
          w: size - 2,
          h: Math.min(size, Math.max(24, box.h)),
        },
        action.run,
        { framed: true, disabled: action.disabled, tone: action.tone },
      ),
    );
  }

  function drawComposer(r: Rect, p: MessageThreadProps) {
    let y = r.y;
    const c = ui.ctx;
    hairline(ui, r.x, r.y, r.w);
    y += 7;
    const target = replying ? built?.byId.get(replying) : undefined;
    if (replying) {
      const text = target
        ? `Replying to ${target.author.name}: ${target.text}`
        : "Replying";
      c.fillStyle = colors.primary;
      c.fillRect(r.x + 2, y + 2, 2, 18);
      boxText(
        ui,
        text.replaceAll("\n", " "),
        { x: r.x + 10, y, w: r.w - 46, h: 22 },
        13,
        colors.textSecondary,
      );
      drawGlyphButton(
        ui,
        `${id}-reply-cancel`,
        "close",
        "Cancel reply",
        { x: r.x + r.w - 28, y, w: 26, h: 22 },
        () => {
          replying = undefined;
          ui.focus = inputId;
        },
      );
      y += 27;
    }
    const h = targetSize(ui, 36),
      bw = Math.max(h, 44);
    const field = { x: r.x, y, w: r.w - bw - 8, h };
    ui.input(
      inputId,
      p.placeholder ?? "Message",
      draft,
      field,
      (text) => {
        draft = text;
      },
      p.maxLength ?? 280,
      { submit: () => send(p), disabled: !!p.sendDisabled },
    );
    const own = ui.hits.at(-1)!;
    own.key = (e) => {
      if (e.key === "Escape" && replying) {
        replying = undefined;
        return true;
      }
      if (isEnter(e)) {
        // Held Enter must not send twice.
        if (!e.repeat) send(p);
        return true;
      }
      return false;
    };
    if (!draft && ui.focus !== inputId)
      boxText(
        ui,
        p.sendDisabled ?? p.placeholder ?? "Message",
        { ...field, x: field.x + 12, w: field.w - 24 },
        15,
        colors.textMuted,
      );
    drawGlyphButton(
      ui,
      `${id}-send`,
      "send",
      "Send",
      { x: r.x + r.w - bw, y, w: bw, h },
      () => send(p),
      {
        framed: true,
        disabled: !draft.trim() || !!p.sendDisabled,
        tone: "primary",
        size: 16,
      },
    );
  }

  return {
    area: list.area,
    reveal: list.reveal,
    get draft() {
      return draft;
    },
    setDraft(text: string) {
      draft = text;
      ui.invalidate();
    },
    replyTo(message?: string) {
      replying = message;
      ui.invalidate();
    },
    draw(r: Rect, p: MessageThreadProps) {
      const now = p.now ?? Date.now(),
        chat = p.variant !== "comments",
        variant = chat ? "chat" : "comments",
        day = dayOf(now);
      if (
        built?.messages !== p.messages ||
        built.variant !== variant ||
        built.unread !== p.unreadFrom ||
        built.day !== day
      )
        built = {
          messages: p.messages,
          variant,
          unread: p.unreadFrom,
          day,
          rows: threadRows(p.messages, variant, now, p.unreadFrom),
          byId: new Map(p.messages.map((m) => [m.id, m])),
        };
      if (replying && !built.byId.has(replying)) replying = undefined;
      const composer = p.onSend
        ? targetSize(ui, 36) + 8 + (replying ? 27 : 0)
        : 0;
      const typing = p.typing?.length ? 22 : 0;
      const top = p.loadingEarlier ? 26 : 0;
      const box = {
        x: r.x,
        y: r.y + top,
        w: r.w,
        h: Math.max(0, r.h - composer - typing - top),
      };
      if (top) {
        drawSpinner(ui, r.x + 8, r.y + 4, 16);
        ui.text(
          "Loading earlier messages",
          r.x + 32,
          r.y + 5,
          13,
          colors.textSecondary,
          r.w - 40,
        );
      }
      list.draw(box, {
        items: built.rows,
        keyOf: (row) => row.key,
        labelOf: (row) => (row.kind === "message" ? row.m.text : row.label),
        isHeading: (row) => row.kind !== "message",
        layoutKey: fontKey(ui) + targetSize(ui, 28) + variant,
        rowHeight: (row, _i, w) =>
          row.kind === "message" ? shape(row, w, chat).h : 30,
        mode: "none",
        hint: "Up and Down move through messages",
        describe: (row) =>
          row.kind === "message"
            ? {
                role: "option",
                label: `${row.m.own ? "You" : row.m.author.name}: ${row.m.text}`,
                description: [
                  row.m.state === "failed"
                    ? (row.m.error ?? "Not sent")
                    : clockText(row.m.at),
                  row.m.state === "sending" ? "Sending" : "",
                ]
                  .filter(Boolean)
                  .join(". "),
              }
            : {},
        status:
          p.status ??
          (p.messages.length
            ? undefined
            : {
                kind: "empty",
                title: chat ? "No messages yet" : "No comments yet",
              }),
        render: (row, at, state) => {
          if (row.kind === "message")
            return drawMessage(row, at, p, state, chat, now);
          const color = row.kind === "unread" ? colors.primary : colors.border;
          const w = textWidth(ui, row.label, 13) + 20,
            mid = at.x + at.w / 2;
          ui.ctx.fillStyle = alpha(color, 0.5);
          ui.ctx.fillRect(at.x + 4, at.y + 15, at.w / 2 - w / 2 - 4, 1);
          ui.ctx.fillRect(mid + w / 2, at.y + 15, at.w / 2 - w / 2 - 4, 1);
          boxText(
            ui,
            row.label,
            at,
            13,
            row.kind === "unread" ? colors.primary : colors.textMuted,
            "center",
          );
        },
      });
      // Ask once for each oldest message, when the start comes into view.
      const first = p.messages[0]?.id;
      if (
        p.onStartReached &&
        first &&
        askedAt !== first &&
        !p.loadingEarlier &&
        !p.status &&
        list.area.limit.y > 0 &&
        list.area.y < 60
      ) {
        askedAt = first;
        p.onStartReached();
      }
      const last = p.messages.at(-1)?.id;
      const atEnd = list.area.y >= list.area.limit.y - 4;
      if (atEnd || seenLast === undefined) seenLast = last;
      else if (chat && !p.status && last !== undefined) {
        const from = p.messages.findIndex((m) => m.id === seenLast);
        const later = p.messages.length - 1 - from;
        const label = later > 0 ? `${later} new` : "Latest";
        const w = textWidth(ui, label, 14) + 34,
          h = targetSize(ui, 28);
        const at = {
          x: box.x + (box.w - w) / 2,
          y: box.y + box.h - h - 6,
          w,
          h,
        };
        ui.button(
          `${id}-latest`,
          "",
          at,
          () => {
            list.area.toEnd();
            seenLast = last;
          },
          {
            variant: later > 0 ? "primary" : "secondary",
            a11y: {
              role: "button",
              label:
                later > 0
                  ? `${label} messages, go to latest`
                  : "Go to latest message",
            },
          },
        );
        drawGlyph(ui, { x: at.x + 10, y: at.y, w: 12, h }, "down", colors.text);
        boxText(ui, label, { ...at, x: at.x + 26, w: w - 34 }, 14);
      }
      if (typing) {
        const names = p.typing!;
        boxText(
          ui,
          names.length === 1
            ? `${names[0]} is writing`
            : names.length === 2
              ? `${names[0]} and ${names[1]} are writing`
              : `${names.length} people are writing`,
          { x: r.x + 6, y: box.y + box.h, w: r.w - 12, h: typing },
          13,
          colors.textMuted,
        );
      }
      if (composer)
        drawComposer(
          { x: r.x, y: r.y + r.h - composer, w: r.w, h: composer },
          p,
        );
    },
  };
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();

export type Presence = "online" | "away" | "busy" | "offline";
const presenceTone: Record<Presence, DataTone> = {
  online: "success",
  away: "warning",
  busy: "danger",
  offline: "muted",
};
export interface ConversationItem {
  readonly id: string;
  readonly name: string;
  readonly preview?: string;
  readonly at?: number;
  readonly unread?: number;
  readonly icon?: DataIcon;
  readonly tone?: DataTone;
  readonly presence?: Presence;
  readonly typing?: boolean;
  readonly muted?: boolean;
  readonly pinned?: boolean;
  /** The last message was not sent. */
  readonly failed?: boolean;
}
export interface ConversationListProps {
  readonly items: readonly ConversationItem[];
  readonly selected?: string;
  readonly onSelect: (id: string) => void;
  readonly now?: number;
  readonly status?: CollectionStatus;
}
/** Conversations with presence, unread counts and a preview. */
export function createConversationList(
  ui: CanvasUI,
  id: string,
  options: { label: string; reducedMotion?: () => boolean },
) {
  const list = createVirtualList<ConversationItem>(ui, id, options);
  return {
    area: list.area,
    reveal: list.reveal,
    focus: list.focus,
    draw(r: Rect, p: ConversationListProps) {
      const now = p.now ?? Date.now();
      list.draw(r, {
        items: p.items,
        rowHeight: 58,
        keyOf: (i) => i.id,
        labelOf: (i) => i.name,
        mode: "single",
        selected: new Set(p.selected ? [p.selected] : []),
        onSelect: (_next, key) => p.onSelect(key),
        describe: (i) => ({
          label: `${i.name}${i.unread ? `, ${i.unread} unread` : ""}`,
          description: [
            i.presence,
            i.typing ? "Writing" : i.preview,
            i.failed ? "Not sent" : "",
          ]
            .filter(Boolean)
            .join(". "),
        }),
        status:
          p.status ??
          (p.items.length
            ? undefined
            : { kind: "empty", title: "No conversations" }),
        render: (item, at, state) => {
          const c = ui.ctx;
          drawItemSurface(ui, at, state);
          if (!state.selected) hairline(ui, at.x, at.y + at.h - 1, at.w);
          const tile = { x: at.x + 10, y: at.y + 10, w: 38, h: 38 },
            tone = toneColor(item.tone ?? "primary");
          drawIconTile(ui, tile, item.icon ?? (() => {}), tone);
          if (!item.icon)
            boxText(ui, initials(item.name), tile, 15, tone, "center");
          if (item.presence) {
            const px = tile.x + tile.w - 3,
              py = tile.y + tile.h - 3;
            c.beginPath();
            c.arc(px, py, 5.5, 0, Math.PI * 2);
            c.fillStyle = colors.panel;
            c.fill();
            c.beginPath();
            c.arc(px, py, 3.5, 0, Math.PI * 2);
            // Offline is a ring, so presence does not depend on colour.
            c.strokeStyle = c.fillStyle = toneColor(
              presenceTone[item.presence],
            );
            c.lineWidth = 1.5;
            if (item.presence === "offline") c.stroke();
            else c.fill();
          }
          const x = tile.x + tile.w + 12;
          let right = at.x + at.w - 10;
          const time = item.at === undefined ? "" : ageText(item.at, now),
            tw = time ? textWidth(ui, time, 12) : 0;
          if (time)
            boxText(
              ui,
              time,
              { x: right - tw - 1, y: at.y + 10, w: tw + 2, h: 16 },
              12,
              item.unread ? colors.primary : colors.textMuted,
              "end",
            );
          let nameRight = right - tw - 8;
          for (const [on, glyph] of [
            [item.pinned, "pin"],
            [item.muted, "minus"],
          ] as const)
            if (on) {
              nameRight -= 15;
              drawGlyph(
                ui,
                { x: nameRight, y: at.y + 11, w: 13, h: 13 },
                glyph,
                colors.textMuted,
              );
            }
          boxText(
            ui,
            item.name,
            { x, y: at.y + 9, w: nameRight - x - 4, h: 18 },
            15,
            colors.text,
          );
          if (item.unread) {
            const label = item.unread > 99 ? "99+" : String(item.unread),
              w = Math.max(20, textWidth(ui, label, 12) + 12);
            c.save();
            framePath(ui, { x: right - w, y: at.y + 30, w, h: 18 }, 0.5, 4);
            c.fillStyle = item.muted ? colors.raised : colors.glow;
            c.fill();
            c.restore();
            boxText(
              ui,
              label,
              { x: right - w, y: at.y + 30, w, h: 18 },
              12,
              colors.text,
              "center",
            );
            right -= w + 8;
          }
          if (item.failed) {
            right -= 16;
            drawGlyph(
              ui,
              { x: right, y: at.y + 31, w: 15, h: 15 },
              "warning",
              colors.danger,
            );
            right -= 6;
          }
          boxText(
            ui,
            item.typing ? "Writing" : (item.preview ?? ""),
            { x, y: at.y + 30, w: right - x, h: 17 },
            13,
            item.typing
              ? colors.primary
              : item.unread
                ? colors.textSecondary
                : colors.textMuted,
            "start",
            "body",
          );
        },
      });
    },
  };
}
