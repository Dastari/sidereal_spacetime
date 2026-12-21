import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "../../layout";
import { palette, type CanvasKey, type CanvasUI } from "../../toolkit";
import { canvasFont, type CanvasTypeface } from "../../typography";
import { drawBoxAction, isEditing } from "./field";
import {
  createSuggestions,
  matchSuggestions,
  type Suggestion,
} from "./suggestions";

type Row = Pick<Rect, "x" | "y" | "w">;
export interface ComposerProps {
  readonly value: string;
  readonly change: (value: string) => void;
  /** The trimmed message. Clear `value` once it is accepted. */
  readonly send: (text: string) => void;
  /** Names offered after "@". */
  readonly people?: readonly Suggestion[];
  /** Commands offered after "/" at the start of a message. */
  readonly commands?: readonly Suggestion[];
  readonly label?: string;
  readonly placeholder?: string;
  readonly max?: number;
  readonly disabled?: boolean;
  readonly pending?: boolean;
  /** Why a message was refused, or why the channel is closed. */
  readonly error?: string;
}

/** The mention or command being typed at the caret, if any. */
export function composerTrigger(text: string, caret: number) {
  const before = text.slice(0, caret);
  const command = /^\/([\w-]*)$/.exec(before);
  if (command) return { kind: "command", start: 0, query: command[1] } as const;
  const person = /(?:^|\s)@([\w-]{0,30})$/.exec(before);
  return person
    ? ({
        kind: "person",
        start: caret - person[1].length - 1,
        query: person[1],
      } as const)
    : undefined;
}

/** A chat box: Enter sends, Shift+Enter adds a line, "@" and "/" suggest, and
 * Up in an empty box brings back the last message sent. */
export function createComposer(ui: CanvasUI, id: string) {
  const list = createSuggestions(ui, id);
  const sent: string[] = [];
  let recall = -1;
  return {
    /** Returns the height used. The box grows with its text, up to five lines. */
    draw(r: Row, props: ComposerProps) {
      const { value, max = 280, disabled, pending } = props;
      const locked = !!(disabled || pending);
      const text = value.trim();
      const over = value.length > max - 40;
      const line = 21;
      const bar = ui.pointerType === "touch" ? 44 : 32;
      const rows = Math.max(
        1,
        Math.min(5, ui.textHeight(id, value, r.w - 23, 15, line) / line),
      );
      const box: Rect = { ...r, h: rows * line + 14 + bar };
      const send = () => {
        if (!text || locked) return;
        if (sent.at(-1) !== text) sent.push(text);
        if (sent.length > 30) sent.shift();
        recall = -1;
        props.send(text);
        ui.invalidate();
      };
      const key = (e: CanvasKey) => {
        if (list.key(e)) return true;
        const back = e.key === "ArrowUp",
          forward = e.key === "ArrowDown";
        const recalled = recall >= 0 && value === sent[recall];
        if ((back && (!value || recalled)) || (forward && recalled)) {
          if (!sent.length) return false;
          recall = back
            ? Math.max(0, (recalled ? recall : sent.length) - 1)
            : recall + 1;
          if (recall >= sent.length) recall = -1;
          props.change(sent[recall] ?? "");
          ui.invalidate();
          return true;
        }
        return false;
      };
      const insert = (mark: string) => {
        ui.focus = id;
        ui.keyboard = true;
        const at = ui.textSelection(id)?.start ?? value.length;
        const gap = mark === "@" && at && !/\s/.test(value[at - 1]) ? " " : "";
        ui.insertText(gap + mark, id);
      };
      const paint = () => {
        const active = isEditing(ui, id);
        ui.fieldFrame(box, {
          focused: active,
          hovered: ui.hover === id,
          disabled,
          tone: props.error ? "danger" : undefined,
        });
        ui.input(
          id,
          props.label ?? "Message",
          value,
          { ...box, h: box.h - bar },
          props.change,
          max,
          {
            frameless: true,
            multiline: true,
            submitOnEnter: true,
            submit: send,
            lineHeight: line,
            content: {
              x: box.x + 11,
              y: box.y + 8,
              w: box.w - 23,
              h: rows * line,
            },
            placeholder: props.placeholder ?? "Message",
            disabled,
            readOnly: pending,
            invalid: !!props.error,
            key,
            a11y: {
              label: props.label ?? "Message",
              description:
                props.error ?? "Enter sends. Shift and Enter adds a line",
            },
          },
        );
        const y = box.y + box.h - bar;
        let x = box.x + 4;
        for (const [mark, label, show] of [
          ["@", "Mention someone", props.people?.length],
          ["/", "Insert a command", props.commands?.length && !value],
        ] as const) {
          if (!show) continue;
          const b = { x, y, w: bar, h: bar };
          const markId = `${id}-mark-${mark === "@" ? "person" : "command"}`;
          if (ui.hover === markId || ui.focus === markId) {
            ui.ctx.fillStyle = uiTheme.colors.raised;
            ui.ctx.fillRect(b.x + 2, b.y + 4, b.w - 4, b.h - 8);
          }
          ui.ctx.save();
          ui.ctx.textAlign = "center";
          ui.text(
            mark,
            b.x + b.w / 2,
            b.y + (b.h - 16) / 2,
            16,
            disabled ? uiTheme.colors.textMuted : palette.blue,
          );
          ui.ctx.restore();
          ui.hits.push({
            id: markId,
            label,
            rect: b,
            disabled: locked,
            keepFocus: true,
            action: () => insert(mark),
          });
          x += bar;
        }
        const right = box.x + box.w - bar - 4;
        const note = props.error ?? (pending ? "Sending" : "");
        const count = `${value.length} / ${max}`;
        const countWidth = over
          ? ui.measureWidth(canvasFont(13), count) + 10
          : 0;
        if (over)
          ui.text(
            count,
            right - countWidth + 2,
            y + (bar - 13) / 2,
            13,
            value.length >= max ? palette.gold : uiTheme.colors.textMuted,
          );
        if (note)
          ui.text(
            note,
            x + 6,
            y + (bar - 13) / 2,
            13,
            props.error ? palette.red : uiTheme.colors.textMuted,
            right - countWidth - x - 12,
          );
        drawBoxAction(
          ui,
          { x: right, y, w: bar, h: bar },
          {
            id: id + "-send",
            icon: "send",
            label: "Send",
            disabled: locked || !text,
            keepFocus: true,
            run: send,
          },
        );
      };
      paint();
      const caret = isEditing(ui, id) ? ui.textSelection(id) : undefined;
      const trigger =
        !locked && caret && caret.start === caret.end
          ? composerTrigger(value, caret.end)
          : undefined;
      const source =
        trigger?.kind === "command" ? props.commands : props.people;
      if (trigger && source?.length)
        list.draw({
          field: id,
          rect: box,
          redraw: paint,
          anchor: ui.textCaret(id, trigger.start),
          title: trigger.kind === "command" ? "Commands" : "People",
          query: `${trigger.kind}${trigger.start}${trigger.query}`,
          items: matchSuggestions(source, trigger.query),
          pick: (item) => {
            ui.selectText(id, trigger.start, caret!.end);
            ui.insertText(
              (trigger.kind === "command" ? "/" : "@") +
                item.label.replace(/^[/@]/, "").replace(/\s+/g, "-") +
                " ",
              id,
            );
          },
        });
      return box.h;
    },
  };
}

export interface ChatSpan {
  readonly text: string;
  readonly kind: "text" | "strong" | "code" | "mention" | "link";
}
/** The small set of marks chat understands: **strong**, `code`, @names and
 * links. Everything else, including any markup, is shown exactly as typed. */
export function parseChat(text: string): ChatSpan[] {
  const spans: ChatSpan[] = [];
  const marks =
    /\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*|`([^`\n]+)`|(?<![\w@])@([\w-]{2,30})|(https:\/\/[^\s<>"')]+)/g;
  let from = 0;
  for (const m of text.matchAll(marks)) {
    if (m.index > from)
      spans.push({ kind: "text", text: text.slice(from, m.index) });
    spans.push(
      m[1]
        ? { kind: "strong", text: m[1] }
        : m[2]
          ? { kind: "code", text: m[2] }
          : m[3]
            ? { kind: "mention", text: "@" + m[3] }
            : { kind: "link", text: m[4] },
    );
    from = m.index + m[0].length;
  }
  if (from < text.length) spans.push({ kind: "text", text: text.slice(from) });
  return spans;
}
/** Draw one message with its marks, wrapped. Returns the height used. */
export function drawChatText(ui: CanvasUI, r: Row, text: string, size = 15) {
  const line = size + 7;
  let x = r.x,
    y = r.y;
  const looks = {
    text: ["body", palette.muted],
    strong: ["label", palette.text],
    code: ["number", palette.gold],
    mention: ["label", palette.blue],
    link: ["body", palette.blue],
  } as const satisfies Record<
    ChatSpan["kind"],
    readonly [CanvasTypeface, string]
  >;
  for (const span of parseChat(text)) {
    const [face, color] = looks[span.kind];
    const font = canvasFont(size, face);
    // Spaces stay with the word before them, and line breaks stand alone.
    for (const word of span.text.match(/\n|[^\s]+[^\S\n]*|[^\S\n]+/g) ?? []) {
      if (word === "\n") {
        x = r.x;
        y += line;
        continue;
      }
      const w = ui.measureWidth(font, word);
      if (x > r.x && x + ui.measureWidth(font, word.trimEnd()) > r.x + r.w) {
        x = r.x;
        y += line;
      }
      ui.text(word, x, y, size, color, r.w, false, face);
      if (span.kind === "link") {
        ui.ctx.fillStyle = color;
        ui.ctx.fillRect(x, y + size + 1, Math.min(w, r.w), 1);
      }
      x += w;
    }
  }
  return y + line - r.y;
}
