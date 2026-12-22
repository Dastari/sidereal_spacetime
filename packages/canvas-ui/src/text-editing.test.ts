import { expect, test } from "vitest";
import {
  createTextEditor,
  diffText,
  fitText,
  layoutLines,
  lineOf,
  nextBoundary,
  nextWord,
  offsetAt,
  previousBoundary,
  previousWord,
  replaceRange,
  selectRange,
  stepHistory,
  syncText,
  wordAt,
} from "./text-editing";

const family = "👨‍👩‍👧";
const width = (text: string) => text.length * 10;

test("whole characters move and delete as one unit", () => {
  for (const cluster of [family, "é", "🇦🇺", "👍🏽", "한"]) {
    const text = `a${cluster}b`;
    expect(nextBoundary(text, 1)).toBe(1 + cluster.length);
    expect(previousBoundary(text, 1 + cluster.length)).toBe(1);
  }
  expect(previousBoundary("a".repeat(200) + "🚀", 202)).toBe(200);
  expect(nextBoundary("ab", 2)).toBe(2);
  expect(previousBoundary("ab", 0)).toBe(0);
});

test("length limits never leave half a character", () => {
  expect(fitText("ab🚀", 3)).toBe("ab");
  expect(fitText(`x${family}`, 5)).toBe("x");
  expect(fitText("abc", 3)).toBe("abc");
});

test("word jumps and word selection follow spaces and punctuation", () => {
  const text = "Wren  bay-two\nnext";
  expect(nextWord(text, 0)).toBe(6);
  expect(previousWord(text, 6)).toBe(0);
  expect(previousWord(text, text.length)).toBe(14);
  expect(wordAt(text, 7)).toEqual({ start: 6, end: 9 });
  expect(wordAt(text, 13)).toEqual({ start: 13, end: 13 });
  expect(wordAt("", 0)).toEqual({ start: 0, end: 0 });
  expect(nextWord("one", 0)).toBe(3);
});

test("typing undoes as one step and redo is cleared by a new edit", () => {
  const e = createTextEditor("");
  for (const c of "Wren") replaceRange(e, e.caret, e.caret, c, 40, "type");
  replaceRange(e, 0, 1, "", 40, "delete");
  expect(e.text).toBe("ren");
  expect(stepHistory(e, "undo")).toBe(true);
  expect(e.text).toBe("Wren");
  stepHistory(e, "undo");
  expect(e.text).toBe("");
  expect(stepHistory(e, "undo")).toBe(false);
  stepHistory(e, "redo");
  expect(e.text).toBe("Wren");
  replaceRange(e, 4, 4, "!", 40);
  expect(stepHistory(e, "redo")).toBe(false);
});

test("over-long insertions are trimmed, and the text after them is kept", () => {
  const e = createTextEditor("abEND");
  replaceRange(e, 2, 2, "cdefg", 7);
  expect(e.text).toBe("abcdEND");
  expect(e.caret).toBe(4);
  expect(replaceRange(e, 4, 4, "x", 7)).toBe(false);
});

test("an owner's rewrite keeps the caret, and a new record resets it", () => {
  const e = createTextEditor("AB");
  selectRange(e, 1, 1);
  replaceRange(e, 1, 1, "x", 40, "type");
  e.reported = true;
  syncText(e, "AXB");
  expect(e).toMatchObject({ caret: 2, text: "AXB" });
  expect(e.undo).toHaveLength(1);
  // Refused: the owner keeps its old value.
  replaceRange(e, 2, 2, "?", 40);
  e.reported = true;
  syncText(e, "AXB");
  expect(e.caret).toBe(2);
  syncText(e, "Another ship");
  expect(e.undo).toHaveLength(0);
  expect(e.caret).toBe(12);
});

test("a system keyboard's edit reads as one replacement at its caret", () => {
  expect(diffText("aaa", "aaaa", 2)).toEqual({ start: 1, end: 1, insert: "a" });
  expect(diffText("teh ship", "the ship", 3)).toEqual({
    start: 1,
    end: 3,
    insert: "he",
  });
  expect(diffText("abc", "ac", 1)).toEqual({ start: 1, end: 2, insert: "" });
  expect(diffText("abc", "abc", 3)).toEqual({ start: 3, end: 3, insert: "" });
});

test("lines break at spaces, split long words and keep every character", () => {
  const text = "hold at the outer marker\n\nABCDEFGHIJKLMNOP end";
  const lines = layoutLines(text, 100, width);
  expect(lines.map((l) => text.slice(l.start, l.end))).toEqual([
    "hold at ",
    "the outer ",
    "marker",
    "",
    "ABCDEFGHIJ",
    "KLMNOP end",
  ]);
  expect(lineOf(lines, 0)).toBe(0);
  expect(lineOf(lines, 8)).toBe(1);
  expect(lineOf(lines, 25)).toBe(3);
  expect(offsetAt(text, lines[1], 34, width)).toBe(11);
  expect(offsetAt(text, lines[1], 36, width)).toBe(12);
  expect(layoutLines("", 100, width)).toEqual([{ start: 0, end: 0 }]);
  // Narrower than one character still makes progress.
  expect(layoutLines("abc", 1, width)).toHaveLength(3);
});
