import { MAX_CHAT_LINKS, type ChatLink } from "@sidereal/content/chat-links";
import { TALENTS } from "@sidereal/content/progression";
import {
  layoutLinkText,
  drawLinkText,
  drawLinkCard,
  closeLinkCard,
  linkTextHeight,
} from "./talk/link-text";
import { createChatHistory, HISTORY_LIMIT } from "./chat-history";
import type { TalkPart } from "./talk/view";
import type { CanvasUI } from "./toolkit";
import { overlaps, type Rect } from "./layout";
import { palette } from "./toolkit";
import { createChatLog, type ChatEntry } from "./kit/data/chat-log";
import { drawText, nameText, textWidth } from "./kit/display/text";
import { onPicture } from "./kit/display/hud";
import { drawInputHint, hintWidth } from "./kit/display/input-hint";
import { showsRings } from "./action-bar";
import { thumbSign } from "./kit/phone/thumb";
import { drawButton, drawIconButton } from "./kit/display/button";
import { focusField } from "./kit/forms/field";
import { drawTabs } from "./kit/overlays/tabs";
import { parseChat, type ChatIntent } from "./player-chat-command";
import type { SpeechBubble } from "./speech-bubble";

export interface PlayerLine {
  id: string;
  channel: string;
  body: string;
  name: string;
  own: boolean;
  speaker: string;
  sentMicros: bigint;
  links?: readonly ChatLink[];
  /** Delivered dialogue keeps its own link types and cards. */
  parts?: readonly TalkPart[];
  /** Already presented by another window or the message column. */
  historyOnly?: boolean;
}
export interface ChatActions {
  invite?: (line: string) => void;
  read: () => readonly PlayerLine[];
  actor: () => string | undefined;
  release: () => void;
  send: (intent: ChatIntent) => Promise<void>;
  head: (id: string) => { x: number; y: number } | undefined;
}
const channels = ["all", "say", "ship", "radio", "whisper", "system"];
const title = (channel: string) => channel[0].toUpperCase() + channel.slice(1);
const color = (channel: string) =>
  ({
    ship: palette.green,
    radio: palette.blue,
    whisper: palette.gold,
    system: palette.muted,
  })[channel] ?? palette.text;
const label = (l: PlayerLine) =>
  title(l.channel) +
  (l.name
    ? "   " +
      (l.channel === "whisper" ? (l.own ? "To " : "From ") : "") +
      nameText(l.name)
    : "");
const field = "chat-message";
const sentAt = (l: PlayerLine) => Number(l.sentMicros) / 1000;
const clock = (l: PlayerLine) => {
  const at = new Date(sentAt(l));
  return [at.getHours(), at.getMinutes(), at.getSeconds()]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
};
const matches = (filter: string, l: PlayerLine) =>
  filter === "all" || l.channel === filter || l.channel === "system";
/** Cut the server's plain text only at server-provided offsets. Player prose is never reparsed. */
function linkedParts(line: PlayerLine) {
  const parts: TalkPart[] = [];
  let at = 0;
  for (const ref of line.links ?? []) {
    const label = line.body.slice(ref.start, ref.end);
    parts.push(line.body.slice(at, ref.start));
    if (ref.kind === "skill") {
      const node = TALENTS.find((n) => n.id === ref.id);
      parts.push(node ? { label, link: { kind: "skill", node } } : label);
    } else
      parts.push({
        label,
        link: { kind: "item", definition: ref.definition, snapshot: ref },
      });
    at = ref.end;
  }
  parts.push(line.body.slice(at));
  return parts;
}
export function createPlayerChat(ui: CanvasUI, actions: ChatActions) {
  const log = createChatLog(ui, "chat-history");
  let open = false,
    draft = "",
    filter = "all",
    actor: string | undefined,
    peer: PlayerLine | undefined,
    selected: PlayerLine | undefined;
  let source: readonly PlayerLine[] | undefined,
    lines: PlayerLine[] = [],
    shown: ChatEntry[] = [],
    notes: PlayerLine[] = [];
  // Keep instance keys out of the editable, spoken draft. Translate only labels inserted here.
  const tokens = new Map<string, string>();
  let drawCards: (() => void)[] = [];
  function content(line: PlayerLine): ChatEntry["content"] {
    if (!line.links?.length && !line.parts) return;
    const parts = line.parts ?? linkedParts(line);
    let layout: ReturnType<typeof layoutLinkText>;
    return (width) => {
      if (layout?.width !== width)
        layout = layoutLinkText(ui, parts, width, 16);
      return {
        height: linkTextHeight(layout),
        draw(id, x, y, view) {
          drawLinkText(ui, id, layout, x, y, Infinity, view);
          drawCards.push(() => drawLinkCard(ui, id, layout.links));
        },
      };
    };
  }
  let serial = 0;
  let preview: PlayerLine[] = [];
  let window: Rect | undefined, place: Rect | undefined;
  const unread = new Set<string>();
  const close = () => {
    closeLinkCard(ui, "chat-history:");
    open = false;
    selected = undefined;
    ui.focus = "";
    ui.keyboard = false;
    ui.invalidate();
  };
  const focus = () => focusField(ui, field);
  const start = () => {
    open = true;
    actions.release();
    focus();
  };
  const reload = () => {
    const rows = actions.read();
    if (source === rows) return;
    const previous = new Set(lines.map((l) => l.id));
    source = rows;
    lines = [...rows, ...notes].sort((a, b) => sentAt(a) - sentAt(b));
    preview = lines
      .filter((line) => !line.historyOnly)
      .slice(-3)
      .reverse();
    for (const line of lines)
      if (!line.own && !previous.has(line.id)) unread.add(line.id);
    const live = new Set(lines.map((l) => l.id));
    for (const id of unread) if (!live.has(id)) unread.delete(id);
    shown = lines
      .filter((l) => matches(filter, l))
      .map((l) => ({
        id: l.id,
        label: clock(l) + "   " + label(l),
        text: l.body,
        content: content(l),
        color: color(l.channel),
        selectable:
          l.channel !== "system" &&
          !!l.name &&
          (!l.own || l.channel === "whisper"),
      }));
  };
  const pick = (value: string) => {
    filter = value;
    peer = selected = undefined;
    source = undefined;
    log.latest();
    focus();
  };
  const history = createChatHistory(({ body, name, parts, sentMicros }) => {
    notes.push({
      id: "local-" + ++serial,
      own: true,
      channel: "system",
      body,
      name,
      speaker: "",
      parts,
      historyOnly: !!name,
      sentMicros: sentMicros ?? BigInt(Date.now()) * 1000n,
    });
    if (notes.length > HISTORY_LIMIT) notes.shift();
    source = undefined;
    ui.invalidate();
  });
  const note = (body: string) => {
    history.record({ body, name: "" });
    log.latest();
  };
  const sending = () =>
    filter === "all" || filter === "system" ? "say" : filter;
  const post = (next: ChatIntent) => {
    if (
      filter !== "all" &&
      filter !== next.channel &&
      next.channel !== "ignore" &&
      next.channel !== "unignore"
    )
      pick("all");
    const owner = actor;
    void actions.send(next).catch(() => {
      if (actor === owner) note("Could not send. Wait a moment and try again.");
    });
    log.latest();
    focus();
  };
  const submit = () => {
    if (!draft.trim()) return;
    const last = [...lines]
      .reverse()
      .find((l) => l.channel === "whisper" && !l.own);
    const next = parseChat(draft, sending(), last, peer);
    if (typeof next === "string") {
      draft = "";
      tokens.clear();
      return note(next);
    }
    let count = 0;
    next.body = next.body.replace(/\[[^\[\]]+\]/gu, (label) => {
      const value = tokens.get(label);
      if (value) count++;
      return value ?? label;
    });
    if (count > MAX_CHAT_LINKS)
      return note(`Send up to ${MAX_CHAT_LINKS} links at a time.`);
    if (next.body.length > 1024) return note("Message too long.");
    draft = "";
    tokens.clear();
    if (!next.body && ["say", "ship", "radio"].includes(next.channel))
      return pick(next.channel);
    if (!next.body && next.channel === "whisper")
      return note("Write a whisper after the name.");
    post(next);
  };
  const reader = () => {
    const now = actions.actor();
    if (actor !== now) {
      if (open) close();
      actor = now;
      tokens.clear();
      draft = "";
      filter = "all";
      source = peer = selected = undefined;
      history.reset();
      log.latest();
      notes = [];
      lines = preview = [];
      unread.clear();
    }
    return actor;
  };
  const update = () => {
    if (!reader()) return "";
    reload();
    const age = preview.length ? Date.now() - sentAt(preview[0]!) : Infinity;
    return (
      serial +
      ":" +
      lines.length +
      ":" +
      (lines.at(-1)?.id ?? "") +
      (!open && age < 12000
        ? ":" + Math.max(0, Math.floor((age - 8000) / 150))
        : "")
    );
  };
  const bubbles = (): SpeechBubble[] => {
    const result: SpeechBubble[] = [];
    const speakers = new Set<string>();
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (Date.now() - sentAt(l) > 5000) break;
      if (!l.speaker || speakers.has(l.speaker)) continue;
      speakers.add(l.speaker);
      const at = actions.head(l.speaker);
      if (!at) continue;
      const chars = [...l.body],
        text = chars.length > 70 ? chars.slice(0, 69).join("") + "…" : l.body;
      result.push({ ...at, id: l.id, text, shown: text.length });
    }
    return result;
  };
  /** `at`: where the button stands on a phone. `clear`: the panels at the left edge, the readings
   * first. In a small window the button stands beside the readings or not at all, and the open chat
   * between the panels or at the other side. */
  const draw = (
    bottom: number,
    besideWindow = false,
    at?: Rect,
    clear: readonly Rect[] = [],
    previewBottom = bottom,
  ) => {
    update();
    if (!actor) return;
    const phone = ui.phone;
    const w = Math.min(510, ui.width - 32);
    place = undefined;
    if (!open) {
      const area = phone?.room(ui);
      const tablet = !area && ui.pointerType === "touch" && showsRings(ui),
        rect = area
          ? (at ?? { x: area.x, y: area.y + 58, w: 94, h: 48 })
          : tablet
            ? { x: 16, y: bottom - 48, w: 48, h: 48 }
            : { x: 16, y: bottom - 34, w: 142, h: 34 };
      // Where it wants to be: what moves out of its way gets it back there.
      place = { ...rect };
      const taken = (r: Rect) =>
          !area &&
          ui.pointerType !== "touch" &&
          [...clear, ...ui.hits.map((q) => q.rect)].some((q) => overlaps(q, r)),
        readings = clear[0];
      if (readings && taken(rect)) {
        rect.x = readings.x + readings.w + 8;
        rect.y = readings.y + readings.h - rect.h;
        // Enter still opens it.
        if (taken(rect)) return;
      }
      const words =
        "Chat" + (unread.size ? " • " + Math.min(99, unread.size) : "");
      if (area || tablet)
        thumbSign(ui, "open-chat", "chat", words, rect, start, unread.size);
      else if (showsRings(ui)) {
        // A key and a word: the button would be the only box at the edge.
        const id = "open-chat",
          lit = ui.hover === id || (ui.keyboard && ui.focus === id),
          key = hintWidth(ui, "Enter", 20) + 8,
          at = { ...rect, x: rect.x + 6, h: 26, y: rect.y + 4 };
        at.w = key + textWidth(ui, words, 15) + 8;
        onPicture(
          ui,
          // Lower than the words: its dark ends before the rings, which are painted alone.
          { ...at, y: at.y + 9, h: 6 },
          () => {
            drawInputHint(ui, at.x, at.y + 3, "Enter", { size: 20 });
            drawText(ui, words, at.x + key, at.y + 4, {
              size: 15,
              color: lit || unread.size ? palette.text : palette.muted,
            });
          },
          0.45,
        );
        ui.hits.push({ id, rect: at, label: words, action: start });
      } else
        drawButton(
          ui,
          "open-chat",
          (ui.pointerType === "touch" ? "Chat" : "Chat   Enter") +
            (unread.size ? " • " + Math.min(99, unread.size) : ""),
          rect,
          start,
          { fontSize: 15 },
        );
      if (!area) {
        let y = Math.min(rect.y, previewBottom);
        for (const l of preview) {
          const age = Date.now() - sentAt(l);
          if (age >= 12000) break;
          ui.ctx.save();
          ui.ctx.globalAlpha *= Math.min(1, (12000 - age) / 4000);
          ui.text(
            label(l) + "   " + l.body,
            18,
            (y -= 22),
            16,
            color(l.channel),
            w,
            true,
          );
          ui.ctx.restore();
        }
      }
      return;
    }
    const vv = globalThis.visualViewport;
    const upper = phone && vv ? Math.max(0, vv.offsetTop / ui.scale) : 0;
    const lower =
      phone && vv
        ? Math.min(ui.height, (vv.height + vv.offsetTop) / ui.scale)
        : ui.height;
    const tabProps = {
      value: filter,
      items: channels.map((id) => ({
        id,
        label: title(id),
        count:
          lines.filter(
            (l) => unread.has(l.id) && (id === "all" || l.channel === id),
          ).length || undefined,
      })),
      change: pick,
    };

    const frame = () => {
      if (phone) {
        return phone.chatPage(
          ui,
          { x: 0, y: upper, w: ui.width, h: lower - upper },
          close,
          tabProps,
        );
      }
      const top = Math.max(
          10,
          ...clear.filter((r) => r.y + r.h < bottom).map((r) => r.y + r.h + 8),
        ),
        // Less than this is no conversation: then rather at the other side.
        fits = bottom - top >= 200,
        right = besideWindow || (!fits && ui.width >= w + 12 + 360),
        h = Math.min(350, bottom - (right || !fits ? 10 : top)),
        y = bottom - h;
      const x = right ? ui.width - w - 12 : 12;
      const panel = { x, y, w, h };
      ui.panel(panel, true);
      ui.panels.push(panel);
      window = panel;
      drawTabs(
        ui,
        "chat-tabs",
        { x: x + 10, y: y + 6, w: w - 60, h: 36 },
        tabProps,
      );
      drawIconButton(
        ui,
        "chat-close",
        "close",
        "Close chat",
        { x: x + w - 42, y: y + 6, w: 34, h: 34 },
        close,
      );
      return { x: x + 10, y: y + 48, w: w - 20, h: h - 58 };
    };
    drawCards = [];
    const r = frame();
    if (!r) return;
    const bar = phone ? 48 : 40,
      y = r.y + r.h - bar;
    const hint = peer ? "To " + nameText(peer.name) : title(sending());
    const context = selected ? nameText(selected.name) : peer ? hint : "";
    const contextHeight = context && r.h >= bar + 55 ? 24 : 0;
    if (contextHeight)
      ui.text(context, r.x + 8, y - 22, 14, palette.gold, r.w - 16);
    const prompt =
      sending() === "whisper" && !peer
        ? "Name and message"
        : contextHeight
          ? "Message"
          : hint + "   ·   /help";
    if (r.h > bar + 24 + contextHeight) {
      const history = { ...r, h: r.h - bar - 7 - contextHeight };
      if (shown.length)
        log.draw(history, shown, (item) => {
          selected = lines.find((l) => l.id === item.id);
          ui.invalidate();
        });
      else
        ui.text(
          "Write to people nearby or choose a channel.",
          r.x + 8,
          r.y + 8,
          15,
          palette.muted,
          r.w - 16,
          false,
          "body",
        );
      if (!log.behind && unread.size) {
        for (const item of shown) if (unread.delete(item.id)) ui.invalidate();
      }
    }
    if (selected) {
      const entry = selected;
      const columns = actions.invite ? 4 : 3;
      const button = (id: string, i: number, run: () => void) =>
        drawButton(
          ui,
          "chat-" + id,
          id,
          {
            x: r.x + (i * (r.w + 8)) / columns,
            y,
            w: (r.w + 8) / columns - 8,
            h: bar,
          },
          run,
          { fontSize: 15 },
        );
      button("Whisper", 0, () => {
        pick("whisper");
        peer = entry;
      });
      button("Ignore", 1, () => {
        selected = undefined;
        post({ channel: "ignore", body: "", target: entry.name, replyTo: "" });
      });
      if (actions.invite)
        button("Invite", 2, () => {
          close();
          actions.invite?.(entry.id);
        });
      button("Cancel", columns - 1, () => {
        selected = undefined;
        focus();
      });
    } else {
      ui.input(
        field,
        "Chat message",
        draft,
        { x: r.x, y, w: r.w - 82, h: bar },
        (v) => {
          draft = v;
        },
        540,
        {
          placeholder: prompt,
          submit,
          key: (e) => e.key === "Enter" && e.repeat,
        },
      );
      drawButton(
        ui,
        "chat-send",
        "Send",
        { x: r.x + r.w - 74, y, w: 74, h: bar },
        submit,
        { disabled: !draft.trim(), variant: "primary" },
      );
    }
    for (const paint of drawCards) paint();
  };
  return {
    history: () => (reader() ? history : undefined),
    insert(kind: "skill" | "item", id: string, name: string) {
      update();
      selected = undefined;
      start();
      const token = "{" + kind + ":" + id + "}";
      let label = "[" + name + "]";
      for (
        let i = 2;
        (tokens.has(label) && tokens.get(label) !== token) ||
        (!tokens.has(label) && draft.includes(label));
        i++
      )
        label = "[" + name + " " + i + "]";
      const value = draft.trimEnd() + (draft.trim() ? " " : "") + label + " ";
      if (value.length > 540) return note("Message too long.");
      tokens.set(label, token);
      draft = value;
    },
    open: () => open,
    /** Where its window stands, so nothing else is put behind it. */
    window: () => (open ? window : undefined),
    /** What it takes of the picture, its button too, or would without a tip there. */
    place: () => (open ? window : place),
    ...{ start, close, update, draw, bubbles },
  };
}
