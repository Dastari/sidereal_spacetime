/** Caret, selection, clipboard and input-method handling for canvas fields.
 *
 * The canvas draws every visible part of a field. While one is focused, an
 * invisible, one-pixel editable `div` beside the canvas holds the browser's
 * text focus. Browsers deliver input-method composition, phone keyboards,
 * dictation, permission-free paste and screen reader text only to an editable
 * element, never to a canvas. It shows nothing, takes no pointer input and is
 * placed at the caret so candidate windows and phone scrolling line up. */
import { uiTheme } from "@sidereal/ui/theme";
import type { Rect } from "./layout";
import {
  cleanText,
  createTextEditor,
  diffText,
  layoutLines,
  lineOf,
  moveCaret,
  nextBoundary,
  nextWord,
  offsetAt,
  previousBoundary,
  previousWord,
  replaceRange,
  selectionOf,
  selectRange,
  stepHistory,
  syncText,
  wordAt,
  type TextEditor,
  type TextLine,
} from "./text-editing";
import type { CanvasUI } from "./toolkit";
import { canvasFont, type CanvasTypeface } from "./typography";

export type TextKeyboard =
  "text" | "decimal" | "numeric" | "tel" | "search" | "email" | "url";

/** What a hit region needs to accept text. Built by `CanvasUI.input`. */
export interface TextEdit {
  value: string;
  max: number;
  change: (text: string) => void;
  submit?: () => void;
  clearOnEscape?: boolean;
  step?: { min: number; max: number };
  multiline?: boolean;
  /** Multi-line only: Enter submits and Shift+Enter adds a line. */
  submitOnEnter?: boolean;
  readOnly?: boolean;
  masked?: boolean;
  /** Clean typed or pasted text before it is inserted. */
  accept?: (text: string) => string;
  /** Separators added by a format. Deleting steps over them. */
  literal?: (character: string) => boolean;
  keyboard?: TextKeyboard;
  invalid?: boolean;
  layout?: TextLayout;
}
export interface TextLayout {
  /** Position of the first line's text, including scroll and alignment. */
  readonly x: number;
  readonly y: number;
  readonly lineHeight: number;
  readonly size: number;
  readonly font: string;
  readonly display: string;
  readonly lines: readonly TextLine[];
  readonly view: Rect;
}
export interface TextPaint {
  readonly size?: number;
  readonly face?: CanvasTypeface;
  readonly color?: string;
  readonly align?: "left" | "center" | "right";
  readonly placeholder?: string;
  readonly multiline?: boolean;
  readonly masked?: boolean;
  readonly lineHeight?: number;
  readonly disabled?: boolean;
  readonly literal?: TextEdit["literal"];
}
export type TextCommand =
  | "backspace"
  | "delete"
  | "clear"
  | "left"
  | "right"
  | "up"
  | "down"
  | "home"
  | "end"
  | "enter"
  | "undo"
  | "redo"
  | "select-all";

type EditHit = CanvasUI["hits"][number] & { edit: TextEdit };
type KeyLike = Pick<
  KeyboardEvent,
  "key" | "code" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey"
> & {
  getModifierState?: (key: string) => boolean;
  preventDefault: () => void;
};

const MAX_EDITORS = 24;
const MAX_LAYOUTS = 64;
const isMac =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");

export class TextInput {
  /** Recent fields keep their undo history and scroll after losing focus. */
  private editors = new Map<string, TextEditor>();
  private wraps = new Map<
    string,
    { text: string; width: number; font: string; lines: TextLine[] }
  >();
  private current = "";
  /** Tab entry selects the whole value, as browsers do. */
  selectOnFocus = false;
  /** A field an on-screen keyboard types into while its keys hold focus. */
  target = "";
  private click = { id: "", at: 0, x: 0, y: 0, count: 0, press: 0 };
  /** Every pointer press on the canvas, so one elsewhere ends a double-click. */
  private presses = 0;
  private dragging?: { id: string; start: number; end: number; unit: number };
  private seen = new WeakMap<TextEditor, string>();
  private proxy?: HTMLElement;
  private composition = false;
  private moving = false;

  constructor(private readonly ui: CanvasUI) {}

  field(id: string): EditHit | undefined {
    const hit = this.ui.hits.find((h) => h.id === id);
    return hit?.edit && !hit.disabled ? (hit as EditHit) : undefined;
  }
  isActive(id: string) {
    return this.ui.focus === id || this.target === id;
  }
  private state(id: string, value: string, literal?: TextEdit["literal"]) {
    let editor = this.editors.get(id);
    if (editor) {
      syncText(editor, value, literal);
      return editor;
    }
    editor = createTextEditor(value);
    this.editors.set(id, editor);
    if (this.editors.size > MAX_EDITORS)
      for (const key of this.editors.keys())
        if (key !== id && !this.isActive(key)) {
          this.editors.delete(key);
          break;
        }
    return editor;
  }
  /** The editor for a field. Focus arriving from elsewhere starts at the end. */
  editor(hit: EditHit) {
    const editor = this.state(hit.id, hit.edit.value, hit.edit.literal);
    if (this.current !== hit.id && this.isActive(hit.id)) {
      this.current = hit.id;
      const end = editor.text.length;
      selectRange(editor, this.selectOnFocus ? 0 : end, end);
      this.selectOnFocus = false;
    }
    return editor;
  }
  private report(hit: EditHit, editor: TextEditor) {
    // Input events can arrive faster than the HUD's paint cadence.
    hit.edit.value = editor.text;
    editor.reported = true;
    hit.edit.change(editor.text);
    this.ui.invalidate();
  }
  private replace(
    hit: EditHit,
    editor: TextEditor,
    start: number,
    end: number,
    text: string,
    run: TextEditor["run"] = "",
  ) {
    const { edit } = hit;
    if (edit.readOnly) return;
    // The field's own rule sees line breaks first, so a pasted list can become tags.
    const insert = cleanText(
      edit.accept && text ? edit.accept(text) : text,
      !!edit.multiline,
    );
    if (text && !insert) return;
    if (replaceRange(editor, start, end, insert, edit.max, run))
      this.report(hit, editor);
    this.ui.invalidate();
  }

  /** Type or paste into a field at its caret, replacing any selection. */
  insert(id: string, text: string, typed = false) {
    const hit = this.field(id);
    if (!hit) return false;
    const editor = this.editor(hit);
    const { start, end } = selectionOf(editor);
    // A space starts a new undo step, so undo removes about a word.
    if (typed && /\s/.test(text)) editor.run = "";
    this.replace(hit, editor, start, end, text, typed ? "type" : "");
    return true;
  }
  /** Replace the whole value as one undoable edit. */
  private setAll(hit: EditHit, editor: TextEditor, value: string) {
    replaceRange(editor, 0, editor.text.length, value, hit.edit.max);
    this.report(hit, editor);
  }
  clear(id: string) {
    const hit = this.field(id);
    if (hit) this.setAll(hit, this.editor(hit), "");
  }
  select(id: string, start: number, end: number) {
    const hit = this.field(id);
    if (!hit) return;
    selectRange(this.editor(hit), start, end);
    this.ui.invalidate();
  }
  selection(id: string) {
    const hit = this.field(id);
    if (!hit || !this.editors.has(id)) return;
    return selectionOf(this.editor(hit));
  }

  private remove(
    hit: EditHit,
    editor: TextEditor,
    forward: boolean,
    unit: "character" | "word" | "line",
  ) {
    const { start, end } = selectionOf(editor);
    if (start !== end) return this.replace(hit, editor, start, end, "");
    const { text } = editor;
    const { literal } = hit.edit;
    let to = start;
    if (unit === "word")
      to = forward ? nextWord(text, start) : previousWord(text, start);
    else if (unit === "line") to = this.lineEdge(hit, editor, forward);
    else {
      do to = forward ? nextBoundary(text, to) : previousBoundary(text, to);
      while (
        literal &&
        to > 0 &&
        to < text.length &&
        literal(forward ? text[to - 1] : text[to])
      );
    }
    this.replace(
      hit,
      editor,
      Math.min(start, to),
      Math.max(start, to),
      "",
      unit === "character" ? "delete" : "",
    );
  }
  private lines(hit: EditHit, editor: TextEditor): readonly TextLine[] {
    const layout = hit.edit.layout;
    // Typing can outrun painting. Fall back to the text's own line breaks.
    if (layout && layout.display.length === editor.text.length)
      return layout.lines;
    let start = 0;
    return editor.text.split("\n").map((line) => {
      const entry = { start, end: start + line.length };
      start = entry.end + 1;
      return entry;
    });
  }
  /** Last caret position on a line: before the space of a soft break. */
  private lineStop(
    lines: readonly TextLine[],
    index: number,
    text: string,
  ): number {
    const { start, end } = lines[index];
    return index + 1 < lines.length &&
      lines[index + 1].start === end &&
      end > start
      ? previousBoundary(text, end)
      : end;
  }
  private lineEdge(hit: EditHit, editor: TextEditor, end: boolean) {
    const lines = this.lines(hit, editor);
    const index = lineOf(lines, editor.caret);
    return end ? this.lineStop(lines, index, editor.text) : lines[index].start;
  }
  private measurer(layout: TextLayout) {
    return (text: string) => this.ui.measureWidth(layout.font, text);
  }
  /** Move by display lines. Returns false in single-line fields. */
  private vertical(
    hit: EditHit,
    editor: TextEditor,
    rows: number,
    extend: boolean,
  ) {
    if (!hit.edit.multiline) return false;
    const lines = this.lines(hit, editor),
      layout = hit.edit.layout;
    const from = lineOf(lines, editor.caret),
      to = from + rows;
    let next: number, goal: number;
    if (!layout) {
      goal = editor.goalX ?? editor.caret - lines[from].start;
      const line = lines[Math.max(0, Math.min(lines.length - 1, to))];
      next = Math.min(line.end, line.start + goal);
    } else {
      const measure = this.measurer(layout);
      goal =
        editor.goalX ??
        measure(layout.display.slice(lines[from].start, editor.caret));
      const index = Math.max(0, Math.min(lines.length - 1, to));
      next = Math.min(
        this.lineStop(lines, index, editor.text),
        offsetAt(layout.display, lines[index], goal, measure),
      );
    }
    if (to < 0) next = 0;
    if (to >= lines.length) next = editor.text.length;
    moveCaret(editor, next, extend);
    editor.goalX = goal;
    this.ui.invalidate();
    return true;
  }
  private horizontal(
    editor: TextEditor,
    forward: boolean,
    word: boolean,
    extend: boolean,
  ) {
    const { start, end } = selectionOf(editor);
    // Without Shift, an arrow first collapses the selection to that side.
    const to =
      start !== end && !extend && !word
        ? forward
          ? end
          : start
        : word
          ? forward
            ? nextWord(editor.text, editor.caret)
            : previousWord(editor.text, editor.caret)
          : forward
            ? nextBoundary(editor.text, editor.caret)
            : previousBoundary(editor.text, editor.caret);
    moveCaret(editor, to, extend);
    this.ui.invalidate();
  }
  private history(
    hit: EditHit,
    editor: TextEditor,
    direction: "undo" | "redo",
  ) {
    if (!hit.edit.readOnly && stepHistory(editor, direction))
      this.report(hit, editor);
  }
  private enter(hit: EditHit, newline = false) {
    const { edit } = hit;
    if (edit.multiline && (newline || !edit.submitOnEnter || !edit.submit))
      this.insert(hit.id, "\n");
    else if (edit.submit) edit.submit();
    else {
      this.ui.keyboard = false;
      this.ui.focus = "";
    }
    this.ui.invalidate();
  }

  /** One editing step from an on-screen keyboard or controller. */
  command(id: string, command: TextCommand) {
    const hit = this.field(id);
    if (!hit) return false;
    const editor = this.editor(hit);
    const { length } = editor.text;
    switch (command) {
      case "backspace":
      case "delete":
        this.remove(hit, editor, command === "delete", "character");
        break;
      case "clear":
        this.setAll(hit, editor, "");
        break;
      case "left":
      case "right":
        this.horizontal(editor, command === "right", false, false);
        break;
      case "up":
      case "down":
        this.vertical(hit, editor, command === "up" ? -1 : 1, false);
        break;
      case "home":
      case "end":
        moveCaret(editor, this.lineEdge(hit, editor, command === "end"));
        break;
      case "enter":
        this.enter(hit);
        break;
      case "undo":
      case "redo":
        this.history(hit, editor, command);
        break;
      case "select-all":
        selectRange(editor, 0, length);
    }
    this.ui.invalidate();
    return true;
  }

  /** Handle a key for the focused field. Unused keys keep their browser
   * default, which also lets native copy, cut and paste events arrive. */
  key(hit: EditHit, e: KeyLike) {
    const editor = this.editor(hit);
    const { edit } = hit;
    const altGraph = !!e.getModifierState?.("AltGraph");
    const mod = (e.ctrlKey || e.metaKey) && !altGraph;
    const word = isMac ? e.altKey : e.ctrlKey;
    const whole = isMac && e.metaKey;
    const extend = !!e.shiftKey;
    const used = () => e.preventDefault();
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowRight": {
        used();
        const forward = e.key === "ArrowRight";
        if (whole)
          moveCaret(editor, this.lineEdge(hit, editor, forward), extend);
        else this.horizontal(editor, forward, word, extend);
        return;
      }
      case "ArrowUp":
      case "ArrowDown":
        if (whole) {
          used();
          moveCaret(
            editor,
            e.key === "ArrowUp" ? 0 : editor.text.length,
            extend,
          );
        } else if (
          this.vertical(hit, editor, e.key === "ArrowUp" ? -1 : 1, extend)
        )
          used();
        return;
      case "PageUp":
      case "PageDown": {
        const rows = edit.layout
          ? Math.max(
              1,
              Math.floor(edit.layout.view.h / edit.layout.lineHeight) - 1,
            )
          : 8;
        if (
          this.vertical(hit, editor, e.key === "PageUp" ? -rows : rows, extend)
        )
          used();
        return;
      }
      case "Home":
      case "End": {
        used();
        const end = e.key === "End";
        moveCaret(
          editor,
          mod
            ? end
              ? editor.text.length
              : 0
            : this.lineEdge(hit, editor, end),
          extend,
        );
        return;
      }
      case "Backspace":
      case "Delete":
        used();
        this.remove(
          hit,
          editor,
          e.key === "Delete",
          whole ? "line" : word ? "word" : "character",
        );
        return;
      case "Enter":
        used();
        if (mod && edit.submit) edit.submit();
        else this.enter(hit, extend);
        return;
    }
    if (mod) {
      // Follow the printed letter on layouts such as AZERTY.
      const letter = /^[a-z]$/i.test(e.key)
        ? e.key.toLowerCase()
        : e.code.replace(/^Key/, "").toLowerCase();
      if (letter === "a") selectRange(editor, 0, editor.text.length);
      else if (letter === "z")
        this.history(hit, editor, extend ? "redo" : "undo");
      else if (letter === "y") this.history(hit, editor, "redo");
      else return;
      used();
      return;
    }
    if (e.altKey && !altGraph && !isMac) return;
    // "Enter", "Shift" and the like are longer than one character.
    if (Array.from(e.key).length !== 1) return;
    used();
    this.insert(hit.id, e.key, true);
  }

  /** Text for a copy or cut. Masked values never reach the clipboard. */
  copy(id: string, cut: boolean) {
    const hit = this.field(id);
    if (!hit || hit.edit.masked) return "";
    const editor = this.editor(hit);
    const { start, end } = selectionOf(editor);
    const text = editor.text.slice(start, end);
    if (cut && text && !hit.edit.readOnly)
      this.replace(hit, editor, start, end, "");
    return text;
  }

  private offset(hit: EditHit, editor: TextEditor, x: number, y: number) {
    const layout = hit.edit.layout;
    if (!layout || layout.display.length !== editor.text.length)
      return editor.text.length;
    const { lines } = layout;
    const index = Math.max(
      0,
      Math.min(
        lines.length - 1,
        Math.floor((y - layout.y) / layout.lineHeight),
      ),
    );
    return Math.min(
      this.lineStop(lines, index, editor.text),
      offsetAt(
        layout.display,
        lines[index],
        x - layout.x,
        this.measurer(layout),
      ),
    );
  }
  countPress() {
    this.presses++;
  }
  press(hit: EditHit, x: number, y: number, extend: boolean) {
    const now = performance.now();
    const { click } = this;
    const again =
      click.id === hit.id &&
      this.presses - click.press <= 1 &&
      now - click.at < 420 &&
      Math.hypot(x - click.x, y - click.y) < 6;
    this.click = {
      id: hit.id,
      at: now,
      x,
      y,
      count: again ? (click.count % 3) + 1 : 1,
      press: this.presses,
    };
    this.current = hit.id;
    this.selectOnFocus = false;
    const editor = this.editor(hit);
    const at = this.offset(hit, editor, x, y);
    const unit = this.click.count;
    if (extend) {
      moveCaret(editor, at, true);
      this.dragging = {
        id: hit.id,
        start: editor.anchor,
        end: editor.anchor,
        unit: 1,
      };
      return;
    }
    // A masked value has no visible words to select.
    const range =
      unit === 1
        ? { start: at, end: at }
        : unit === 2 && !hit.edit.masked
          ? wordAt(editor.text, at)
          : hit.edit.multiline && !hit.edit.masked
            ? {
                start: editor.text.lastIndexOf("\n", at - 1) + 1,
                end: (editor.text + "\n").indexOf("\n", at),
              }
            : { start: 0, end: editor.text.length };
    selectRange(editor, range.start, range.end);
    this.dragging = { id: hit.id, ...range, unit };
  }
  drag(x: number, y: number) {
    const { dragging } = this;
    const hit = dragging && this.field(dragging.id);
    // A finger drag after a single tap is a scroll or a slip, not a selection.
    if (
      !dragging ||
      !hit ||
      (this.ui.pointerType === "touch" && dragging.unit === 1)
    )
      return;
    const editor = this.editor(hit);
    const at = this.offset(hit, editor, x, y);
    const word =
      dragging.unit === 2 ? wordAt(editor.text, at) : { start: at, end: at };
    if (at < dragging.start) selectRange(editor, dragging.end, word.start);
    else selectRange(editor, dragging.start, Math.max(dragging.end, word.end));
    this.ui.invalidate();
  }
  release() {
    this.dragging = undefined;
  }

  /** Display lines for a width, remembered per field between edits. */
  wrap(id: string, text: string, width: number, font: string) {
    const known = this.wraps.get(id);
    if (
      known &&
      known.text === text &&
      known.width === width &&
      known.font === font
    )
      return known.lines;
    const lines = layoutLines(text, Math.max(8, width), (part) =>
      this.ui.measureWidth(font, part),
    );
    this.wraps.delete(id);
    this.wraps.set(id, { text, width, font, lines });
    if (this.wraps.size > MAX_LAYOUTS)
      this.wraps.delete(this.wraps.keys().next().value!);
    return lines;
  }
  /** A new font changes every width. */
  resetMetrics() {
    this.wraps.clear();
  }

  /** Paint the text, selection and caret of a field inside `view`. */
  paint(id: string, value: string, view: Rect, o: TextPaint): TextLayout {
    const { ui } = this,
      c = ui.ctx;
    // Bullets are small glyphs, so masked text is drawn larger.
    const size = Math.round((o.size ?? 16) * (o.masked ? 1.4 : 1)),
      font = canvasFont(size, o.face ?? "label"),
      lineHeight = o.multiline ? (o.lineHeight ?? size + 6) : view.h;
    const active = this.isActive(id) && !o.disabled;
    let editor = this.editors.get(id);
    if (active)
      editor = this.editor({
        id,
        edit: { value, literal: o.literal },
      } as unknown as EditHit);
    else if (editor) syncText(editor, value, o.literal);
    const display = o.masked ? "•".repeat(value.length) : value;
    const lines = o.multiline
      ? this.wrap(id, display, view.w, font)
      : [{ start: 0, end: display.length }];
    const measure = (text: string) => ui.measureWidth(font, text);
    const color =
      o.color ?? (o.disabled ? uiTheme.colors.textMuted : uiTheme.colors.text);
    const total = o.multiline ? 0 : measure(display);
    let x = view.x,
      y = view.y;
    if (o.multiline) {
      const overflow = Math.max(0, lines.length * lineHeight - view.h);
      if (editor) {
        if (active && this.changed(editor)) {
          const top = lineOf(lines, editor.caret) * lineHeight;
          editor.scrollY = Math.max(
            top + lineHeight - view.h,
            Math.min(top, editor.scrollY),
          );
        }
        editor.scrollY = Math.max(0, Math.min(overflow, editor.scrollY));
        y -= editor.scrollY;
      }
    } else if (total > view.w - 2 && active && editor) {
      if (this.changed(editor)) {
        const at = measure(display.slice(0, editor.caret));
        // Keep some text visible past the caret in both directions.
        const margin = Math.min(24, view.w / 4);
        if (at - editor.scrollX > view.w - 2)
          editor.scrollX = at - view.w + margin;
        else if (at < editor.scrollX) editor.scrollX = at - margin;
      }
      editor.scrollX = Math.max(
        0,
        Math.min(total - view.w + 2, editor.scrollX),
      );
      x -= editor.scrollX;
    } else {
      if (editor) {
        editor.scrollX = 0;
        this.changed(editor);
      }
      if (o.align && o.align !== "left")
        x += Math.max(0, view.w - 2 - total) * (o.align === "center" ? 0.5 : 1);
    }
    const layout: TextLayout = {
      x,
      y,
      lineHeight,
      size,
      font,
      display,
      lines,
      view,
    };
    if (view.w <= 0 || view.h <= 0) return layout;
    const drop = (lineHeight - size) / 2;
    c.save();
    c.beginPath();
    c.rect(view.x - 1, view.y, view.w + 2, view.h);
    c.clip();
    const placeholder = !value && o.placeholder;
    if (placeholder)
      ui.text(
        placeholder,
        // The caret stands before it, not in its first letter.
        view.x + (active ? 5 : 0),
        view.y + drop,
        size,
        uiTheme.colors.textMuted,
        view.w,
        false,
        o.face,
      );
    else if (!o.multiline && !active)
      ui.text(display, x, y + drop, size, color, view.w, false, o.face);
    const range = active && editor && selectionOf(editor);
    const first = o.multiline
        ? Math.max(0, Math.floor((view.y - y) / lineHeight))
        : 0,
      last = o.multiline
        ? Math.min(
            lines.length - 1,
            Math.floor((view.y + view.h - y) / lineHeight),
          )
        : 0;
    for (let i = first; i <= last && !placeholder; i++) {
      const line = lines[i],
        top = y + i * lineHeight;
      if (range && range.end > range.start) {
        const from = Math.max(range.start, line.start),
          to = Math.min(range.end, line.end);
        if (from < to || (from === to && range.end > line.end)) {
          const left = measure(display.slice(line.start, from));
          // A selected line break shows as a short tail.
          const right =
            measure(display.slice(line.start, to)) +
            (range.end > line.end ? 5 : 0);
          c.save();
          c.globalAlpha = 0.34;
          c.fillStyle = uiTheme.colors.primary;
          c.fillRect(x + left, top + drop - 3, right - left, size + 6);
          c.restore();
        }
      }
      if (o.multiline || active)
        ui.text(
          display.slice(line.start, line.end),
          x,
          top + drop,
          size,
          color,
          undefined,
          false,
          o.face,
        );
      if (editor?.composing && this.composition && active) {
        const from = Math.max(editor.composing.start, line.start),
          to = Math.min(editor.composing.end, line.end);
        if (from < to) {
          const left = measure(display.slice(line.start, from));
          c.fillStyle = uiTheme.colors.warning;
          c.fillRect(
            x + left,
            top + drop + size + 2,
            measure(display.slice(line.start, to)) - left,
            1,
          );
        }
      }
    }
    if (active) {
      const caret = this.caretIn(layout, editor!.caret);
      c.fillStyle = uiTheme.colors.primary;
      c.shadowColor = uiTheme.colors.primary;
      c.shadowBlur = 4;
      // A steady caret: blinking would repaint the whole HUD twice a second.
      c.fillRect(Math.round(caret.x), caret.y - 2, 2, size + 4);
      c.shadowBlur = 0;
    }
    c.restore();
    return layout;
  }
  /** True once after the caret or text moves, so wheel scrolling can leave it. */
  private changed(editor: TextEditor) {
    const key = `${editor.caret}:${editor.text.length}`;
    if (this.seen.get(editor) === key) return false;
    this.seen.set(editor, key);
    return true;
  }
  private caretIn(layout: TextLayout, offset: number) {
    const index = lineOf(layout.lines, offset);
    return {
      x:
        layout.x +
        this.ui.measureWidth(
          layout.font,
          layout.display.slice(layout.lines[index].start, offset),
        ),
      y:
        layout.y +
        index * layout.lineHeight +
        (layout.lineHeight - layout.size) / 2,
    };
  }
  /** Where a character sits, for lists that open at the caret. */
  caretRect(id: string, offset?: number): Rect | undefined {
    const layout = this.field(id)?.edit.layout;
    if (!layout) return;
    const at = Math.min(
      layout.display.length,
      offset ?? this.editors.get(id)?.caret ?? layout.display.length,
    );
    return { ...this.caretIn(layout, at), w: 2, h: layout.size };
  }
  /** Scroll a long multi-line field. Returns false when it already ends there. */
  scroll(id: string, value: string, dy: number, overflow: number) {
    if (overflow <= 0) return false;
    const editor = this.state(id, value);
    const next = Math.max(0, Math.min(overflow, editor.scrollY + dy));
    if (next === editor.scrollY) return false;
    editor.scrollY = next;
    return true;
  }
  scrollTop(id: string) {
    return this.editors.get(id)?.scrollY ?? 0;
  }

  /** True while the hidden text element holds the browser's focus. */
  owns(target: EventTarget | null = document.activeElement) {
    return !!this.proxy && target === this.proxy;
  }
  /** The element must exist before a tap ends, or iOS opens no keyboard. */
  private element() {
    if (this.proxy) return this.proxy;
    const parent = this.ui.canvas.parentElement;
    if (!parent || typeof document.createElement !== "function") return;
    const el = document.createElement("div");
    el.contentEditable = "true";
    el.tabIndex = -1;
    el.spellcheck = false;
    el.setAttribute("role", "textbox");
    el.setAttribute("autocorrect", "off");
    el.setAttribute("autocapitalize", "off");
    el.setAttribute("data-canvas-text", "");
    // 16px stops iOS from zooming the page. pre-wrap keeps spaces as typed.
    el.style.cssText =
      "position:fixed;width:1px;height:1em;overflow:hidden;opacity:0;" +
      "pointer-events:none;white-space:pre-wrap;outline:none;border:0;" +
      "margin:0;padding:0;font-size:16px;line-height:1;z-index:-1";
    el.addEventListener("beforeinput", this.beforeInput);
    el.addEventListener("input", this.read);
    el.addEventListener("compositionstart", () => (this.composition = true));
    el.addEventListener("compositionend", () => {
      this.read();
      this.composition = false;
      const hit = this.field(this.ui.focus);
      if (hit) this.editor(hit).composing = undefined;
      this.ui.invalidate();
    });
    el.addEventListener("blur", this.lost);
    document.addEventListener("selectionchange", this.selected);
    parent.append(el);
    return (this.proxy = el);
  }
  private beforeInput = (e: InputEvent) => {
    const hit = this.field(this.ui.focus);
    if (!hit || hit.edit.readOnly) return e.preventDefault();
    if (e.isComposing || /Composition/.test(e.inputType)) return;
    const id = hit.id,
      editor = this.editor(hit);
    switch (e.inputType) {
      case "insertText":
        if (e.data) this.insert(id, e.data, true);
        break;
      case "insertParagraph":
      case "insertLineBreak":
        this.enter(hit);
        break;
      case "deleteContentBackward":
      case "deleteContentForward":
        this.remove(hit, editor, /Forward/.test(e.inputType), "character");
        break;
      case "deleteWordBackward":
      case "deleteWordForward":
        this.remove(hit, editor, /Forward/.test(e.inputType), "word");
        break;
      case "historyUndo":
      case "historyRedo":
        this.history(
          hit,
          editor,
          e.inputType === "historyUndo" ? "undo" : "redo",
        );
        break;
      case "insertReplacementText":
        // Autocorrect edits the element itself; `read` picks up the difference.
        return;
    }
    e.preventDefault();
    this.sync();
  };
  /** Adopt an edit the browser made in the hidden element. */
  private read = () => {
    const hit = this.field(this.ui.focus),
      el = this.proxy;
    if (!hit || !el || hit.edit.readOnly) return;
    const editor = this.editor(hit);
    const selection = getSelection();
    const after = (el.textContent ?? "").replace(/\u00a0/g, " ");
    const caret = el.contains(selection?.focusNode ?? null)
      ? Math.min(after.length, selection!.focusOffset)
      : after.length;
    const { start, end, insert } = diffText(
      this.mirror(hit, editor),
      after,
      caret,
    );
    if (start === end && !insert) return;
    this.replace(hit, editor, start, end, insert, "type");
    if (this.composition)
      editor.composing = { start, end: start + insert.length };
    this.ui.invalidate();
  };
  private mirror(hit: EditHit, editor: TextEditor) {
    // Autofill and learning keyboards must not see a masked value.
    return hit.edit.masked ? "•".repeat(editor.text.length) : editor.text;
  }
  /** Phone keyboards can move the caret themselves. */
  private selected = () => {
    if (this.composition || !this.owns()) return;
    const hit = this.field(this.ui.focus),
      selection = getSelection(),
      el = this.proxy!;
    if (!hit || !selection || !el.contains(selection.focusNode)) return;
    const editor = this.editor(hit);
    if (el.textContent !== this.mirror(hit, editor)) return;
    const { anchorOffset, focusOffset } = selection;
    if (anchorOffset === editor.anchor && focusOffset === editor.caret) return;
    selectRange(editor, anchorOffset, focusOffset);
    this.ui.invalidate();
  };
  /** The phone keyboard was closed, or another page element took focus. */
  private lost = (e: FocusEvent) => {
    this.composition = false;
    if (
      this.moving ||
      e.relatedTarget === this.ui.canvas ||
      !document.hasFocus()
    )
      return;
    if (this.field(this.ui.focus)) {
      this.ui.focus = "";
      this.ui.keyboard = false;
      this.ui.invalidate();
    }
  };
  /** Keep the hidden element on the focused field. */
  sync() {
    if (typeof document === "undefined") return;
    const hit = this.field(this.ui.focus);
    if (!hit) {
      if (!this.isActive(this.current)) this.current = "";
      if (this.owns()) {
        this.moving = true;
        this.ui.canvas.focus({ preventScroll: true });
        this.moving = false;
      }
      return;
    }
    const el = this.element();
    if (!el) return;
    const held = document.activeElement;
    if (held !== el) {
      // Never take focus from another part of the page.
      if (held && held !== document.body && held !== this.ui.canvas) return;
      if (this.ui.canvas.closest("[inert]")) return;
      el.focus({ preventScroll: true });
    }
    if (this.composition) return;
    const editor = this.editor(hit),
      text = this.mirror(hit, editor);
    if (el.textContent !== text) el.textContent = text;
    const node = el.firstChild ?? el,
      selection = getSelection();
    if (
      selection &&
      (selection.anchorNode !== node ||
        selection.focusNode !== node ||
        selection.anchorOffset !== editor.anchor ||
        selection.focusOffset !== editor.caret)
    )
      selection.setBaseAndExtent(node, editor.anchor, node, editor.caret);
    this.describe(el, hit);
  }
  private described = "";
  private describe(el: HTMLElement, hit: EditHit) {
    const { edit } = hit;
    const at = this.caretRect(hit.id) ?? hit.rect,
      frame = this.ui.canvas.getBoundingClientRect(),
      { scale } = this.ui;
    const left = Math.round(frame.left + at.x * scale),
      top = Math.round(frame.top + at.y * scale);
    const mode = this.target === hit.id ? "none" : (edit.keyboard ?? "text");
    const enter = edit.multiline && !edit.submitOnEnter ? "enter" : "done";
    const key = [
      left,
      top,
      mode,
      enter,
      hit.label,
      hit.a11y?.description,
      edit.invalid,
      edit.readOnly,
    ].join("\0");
    if (key === this.described) return;
    this.described = key;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.inputMode = mode;
    el.enterKeyHint = enter;
    el.setAttribute("aria-label", hit.label);
    el.setAttribute("aria-description", hit.a11y?.description ?? "");
    el.setAttribute("aria-multiline", String(!!edit.multiline));
    el.setAttribute("aria-invalid", String(!!edit.invalid));
    el.setAttribute("aria-readonly", String(!!edit.readOnly));
  }
  dispose() {
    if (!this.proxy) return;
    document.removeEventListener("selectionchange", this.selected);
    this.moving = true;
    this.proxy.remove();
    this.proxy = undefined;
  }
}
