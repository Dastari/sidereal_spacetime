/** Text editing rules shared by every canvas field. No drawing and no DOM.
 * Offsets are UTF-16 indexes, always placed between whole characters. */

export interface TextSnapshot {
  readonly text: string;
  readonly anchor: number;
  readonly caret: number;
}
export interface TextEditor {
  text: string;
  /** The fixed end of a selection. Equal to `caret` when nothing is selected. */
  anchor: number;
  caret: number;
  undo: TextSnapshot[];
  redo: TextSnapshot[];
  /** Consecutive typing or deleting undoes as one step. */
  run: "" | "type" | "delete";
  scrollX: number;
  scrollY: number;
  /** Column kept while moving up and down through shorter lines. */
  goalX?: number;
  /** Text an input method is still composing, already present in `text`. */
  composing?: { start: number; end: number };
  /** The owner has not yet answered the last change this editor reported. */
  reported: boolean;
}
export interface TextLine {
  readonly start: number;
  /** End of the visible text, before any line break. */
  readonly end: number;
}

const MAX_UNDO = 100;

export function createTextEditor(text: string): TextEditor {
  return {
    text,
    anchor: text.length,
    caret: text.length,
    undo: [],
    redo: [],
    run: "",
    scrollX: 0,
    scrollY: 0,
    reported: false,
  };
}

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : undefined;
const words =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "word" })
    : undefined;
const simple = /^[\x20-\x7e]*$/;

/** The character boundary after `i`. Never splits an emoji or an accent. */
export function nextBoundary(text: string, i: number) {
  if (i >= text.length) return text.length;
  // Long enough for joined emoji, short enough to stay cheap in long text.
  const part = text.slice(i, i + 64);
  if (simple.test(part.slice(0, 2))) return i + 1;
  const first = graphemes?.segment(part)[Symbol.iterator]().next().value;
  return (
    i + (first ? first.segment.length : (Array.from(part)[0]?.length ?? 1))
  );
}
/** The character boundary before `i`. */
export function previousBoundary(text: string, i: number) {
  if (i <= 0) return 0;
  if (simple.test(text.slice(Math.max(0, i - 2), i))) return i - 1;
  let from = Math.max(0, i - 64);
  if (/[\uDC00-\uDFFF]/.test(text[from] ?? "") && from) from--;
  const part = text.slice(from, i);
  if (!graphemes) return i - (Array.from(part).at(-1)?.length ?? 1);
  let last = 0;
  for (const segment of graphemes.segment(part)) last = segment.index;
  return from + last;
}
/** Move an arbitrary offset to the character boundary at or before it. */
export function snapBoundary(text: string, i: number) {
  if (i <= 0) return 0;
  if (i >= text.length) return text.length;
  if (simple.test(text.slice(i - 1, i + 1))) return i;
  const start = previousBoundary(text, i + 1);
  const end = nextBoundary(text, start);
  return end <= i ? end : start;
}

const isSpace = (c: string) => /\s/.test(c);
/** The word, run of spaces or symbol touching `i`. Double-click selects it. */
export function wordAt(text: string, i: number) {
  if (!text) return { start: 0, end: 0 };
  const at = Math.min(Math.max(0, i), text.length - 1);
  // Words never cross a line break, so a long document stays cheap.
  const from = text.lastIndexOf("\n", at - 1) + 1;
  if (text[at] === "\n") return { start: at, end: at };
  const stop = text.indexOf("\n", at);
  const line = text.slice(from, stop < 0 ? text.length : stop);
  if (words) {
    const found = words.segment(line).containing(at - from);
    if (found)
      return {
        start: from + found.index,
        end: from + found.index + found.segment.length,
      };
  }
  const space = isSpace(text[at]);
  let start = at,
    end = at + 1;
  while (start > from && isSpace(text[start - 1]) === space) start--;
  while (end < from + line.length && isSpace(text[end]) === space) end++;
  return { start, end };
}
export function previousWord(text: string, i: number) {
  while (i > 0 && isSpace(text[i - 1])) i--;
  return i > 0 ? wordAt(text, i - 1).start : 0;
}
export function nextWord(text: string, i: number) {
  if (i < text.length && !isSpace(text[i]))
    i = Math.max(i + 1, wordAt(text, i).end);
  while (i < text.length && isSpace(text[i])) i++;
  return Math.min(i, text.length);
}

export const selectionOf = (e: Pick<TextEditor, "anchor" | "caret">) => ({
  start: Math.min(e.anchor, e.caret),
  end: Math.max(e.anchor, e.caret),
});

export function moveCaret(editor: TextEditor, to: number, extend = false) {
  editor.caret = snapBoundary(editor.text, to);
  if (!extend) editor.anchor = editor.caret;
  editor.run = "";
  editor.goalX = undefined;
}
export function selectRange(editor: TextEditor, start: number, end: number) {
  editor.anchor = snapBoundary(editor.text, start);
  editor.caret = snapBoundary(editor.text, end);
  editor.run = "";
  editor.goalX = undefined;
}

/** Cut text to `max` units without leaving half a character. */
export function fitText(text: string, max: number) {
  return text.length <= max
    ? text
    : text.slice(0, snapBoundary(text, Math.max(0, max)));
}
/** One line fields drop line breaks. Editors keep them in one form. */
export const cleanText = (text: string, multiline: boolean) =>
  multiline ? text.replace(/\r\n?/g, "\n") : text.replace(/[\r\n]/g, "");

/** Replace a range as one edit. Returns false when nothing changed.
 * Text over the limit is trimmed from the insertion, never from the tail. */
export function replaceRange(
  editor: TextEditor,
  start: number,
  end: number,
  insert: string,
  max: number,
  run: TextEditor["run"] = "",
) {
  const { text } = editor;
  const room = max - (text.length - (end - start));
  const value = fitText(insert, Math.max(0, room));
  if (start === end && !value) return false;
  const next = text.slice(0, start) + value + text.slice(end);
  if (next === text) {
    editor.anchor = editor.caret = start + value.length;
    return false;
  }
  if (!run || editor.run !== run) remember(editor);
  editor.redo = [];
  editor.text = next;
  editor.anchor = editor.caret = start + value.length;
  editor.run = run;
  editor.goalX = undefined;
  return true;
}
function remember({ undo, text, anchor, caret }: TextEditor) {
  undo.push({ text, anchor, caret });
  if (undo.length > MAX_UNDO) undo.shift();
}
export function stepHistory(editor: TextEditor, direction: "undo" | "redo") {
  const from = editor[direction];
  const to = editor[direction === "undo" ? "redo" : "undo"];
  let entry = from.pop();
  // An owner that refuses or rewrites an edit can leave steps with no effect.
  while (entry && entry.text === editor.text) entry = from.pop();
  if (!entry) return false;
  to.push({ text: editor.text, anchor: editor.anchor, caret: editor.caret });
  editor.text = entry.text;
  editor.anchor = entry.anchor;
  editor.caret = entry.caret;
  editor.run = "";
  editor.goalX = undefined;
  return true;
}

/** Adopt the owner's value. Owners may upper-case, filter or refuse an edit,
 * so the caret keeps its distance from the end of the text, or, where a format
 * adds separators, the count of real characters before it. A value the user
 * did not cause, such as another record, starts a new history. */
export function syncText(
  editor: TextEditor,
  value: string,
  literal?: (character: string) => boolean,
) {
  const answered = editor.reported;
  editor.reported = false;
  if (editor.text === value) return;
  let caret = value.length - (editor.text.length - editor.caret);
  if (literal) {
    let real = 0;
    for (let i = 0; i < editor.caret; i++) if (!literal(editor.text[i])) real++;
    for (caret = 0; caret < value.length && real > 0; caret++)
      if (!literal(value[caret])) real--;
  }
  editor.text = value;
  editor.caret = editor.anchor = snapBoundary(value, caret);
  editor.composing = undefined;
  editor.run = "";
  if (!answered) {
    editor.undo = [];
    editor.redo = [];
    editor.caret = editor.anchor = value.length;
    editor.scrollX = editor.scrollY = 0;
  }
}

/** The single replacement that turns `before` into `after`, given where the
 * caret ended up. Used to read an edit made by a system keyboard. */
export function diffText(before: string, after: string, caret: number) {
  const limit = Math.min(before.length, after.length);
  let suffix = 0;
  while (
    suffix < Math.min(limit, Math.max(0, after.length - caret)) &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  )
    suffix++;
  let start = 0;
  while (start < limit - suffix && before[start] === after[start]) start++;
  return {
    start,
    end: before.length - suffix,
    insert: after.slice(start, after.length - suffix),
  };
}

/** Break text into display lines. Breaks after spaces, and inside a word only
 * when the word alone is too wide. Trailing spaces hang past the edge. */
export function layoutLines(
  text: string,
  width: number,
  measure: (text: string) => number,
): TextLine[] {
  const lines: TextLine[] = [];
  let from = 0;
  for (const paragraph of text.split("\n")) {
    const stop = from + paragraph.length;
    let start = from;
    while (start < stop && measure(text.slice(start, stop).trimEnd()) > width) {
      let lo = start + 1,
        hi = stop;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (measure(text.slice(start, mid)) <= width) lo = mid;
        else hi = mid - 1;
      }
      let end = lo;
      if (!isSpace(text[end])) {
        const space = text.slice(start, end).search(/\s\S*$/);
        end =
          space > 0
            ? start + space + 1
            : Math.max(nextBoundary(text, start), snapBoundary(text, end));
      }
      while (end < stop && text[end] === " ") end++;
      lines.push({ start, end });
      start = end;
    }
    if (start < stop || start === from) lines.push({ start, end: stop });
    from = stop + 1;
  }
  return lines;
}
/** A caret at a soft break belongs to the start of the following line. */
export function lineOf(lines: readonly TextLine[], i: number) {
  let line = 0;
  while (line + 1 < lines.length && lines[line + 1].start <= i) line++;
  return line;
}
/** The offset whose left edge is nearest `x`. */
export function offsetAt(
  text: string,
  line: TextLine,
  x: number,
  measure: (text: string) => number,
) {
  let lo = line.start,
    hi = line.end;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(text.slice(line.start, mid)) <= x) lo = mid;
    else hi = mid - 1;
  }
  const left = snapBoundary(text, lo);
  const right = Math.min(line.end, nextBoundary(text, left));
  const a = measure(text.slice(line.start, left)),
    b = measure(text.slice(line.start, right));
  return x - a > b - x ? right : left;
}
