import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import type { CanvasInputOptions } from "./toolkit";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Glyphs are 7px wide and the text starts 12px inside the field. */
function field(
  initial: string,
  options: CanvasInputOptions = {},
  max = 200,
  rect = { x: 0, y: 0, w: 200, h: 36 },
  accept: (value: string, previous: string) => string = (v) => v,
) {
  const f = kitFixture();
  let value = initial;
  f.ui.modal = true;
  f.ui.draw = () => {
    f.ui.input(
      "name",
      "Name",
      value,
      rect,
      (v) => (value = accept(v, value)),
      max,
      options,
    );
    f.ui.button("after", "After", { x: 0, y: 300, w: 80, h: 30 }, () => {});
  };
  f.paint();
  return {
    ...f,
    value: () => value,
    set: (v: string) => {
      value = v;
      f.paint();
    },
    sel: () => f.ui.textSelection("name"),
    focus() {
      f.ui.focus = "name";
      f.ui.keyboard = true;
      f.paint();
    },
  };
}
const shift = { shiftKey: true },
  ctrl = { ctrlKey: true };

test("a click places the caret, and typing inserts there", () => {
  const f = field("Wren");
  f.clickAt(12 + 7 * 2 + 1, 18);
  f.type("--");
  expect(f.value()).toBe("Wr--en");
  f.key("ArrowLeft");
  f.key("Delete");
  expect(f.value()).toBe("Wr-en");
  f.key("Home");
  f.type(">");
  f.key("End");
  f.type("<");
  expect(f.value()).toBe(">Wr-en<");
});

test("programmatic focus starts at the end and Tab selects the value", () => {
  const f = field("Wren");
  f.focus();
  expect(f.sel()).toEqual({ start: 4, end: 4 });
  f.key("Tab");
  expect(f.ui.focus).toBe("after");
  f.key("Tab");
  expect(f.sel()).toEqual({ start: 0, end: 4 });
  f.type("K");
  expect(f.value()).toBe("K");
});

test("Shift, word and line keys extend the selection", () => {
  const f = field("hold at marker");
  f.focus();
  f.key("ArrowLeft", { ...ctrl, ...shift });
  expect(f.sel()).toEqual({ start: 8, end: 14 });
  f.key("ArrowLeft");
  expect(f.sel()).toEqual({ start: 8, end: 8 });
  f.key("Home", shift);
  expect(f.sel()).toEqual({ start: 0, end: 8 });
  f.key("Backspace");
  expect(f.value()).toBe("marker");
  f.key("End");
  f.key("Backspace", ctrl);
  expect(f.value()).toBe("");
});

test("mouse drag, Shift+click and repeated clicks select", () => {
  const f = field("hold at marker");
  f.pointer("pointerdown", 12, 18);
  f.pointer("pointermove", 12 + 7 * 4, 18);
  f.pointer("pointerup", 12 + 7 * 4, 18);
  f.paint();
  expect(f.sel()).toEqual({ start: 0, end: 4 });
  f.pointer("pointerdown", 12 + 7 * 7, 18, shift);
  f.pointer("pointerup", 12 + 7 * 7, 18, shift);
  expect(f.sel()).toEqual({ start: 0, end: 7 });
  f.advance(1000);
  const x = 12 + 7 * 6;
  f.clickAt(x, 18);
  f.clickAt(x, 18);
  expect(f.sel()).toEqual({ start: 5, end: 7 });
  f.clickAt(x, 18);
  expect(f.sel()).toEqual({ start: 0, end: 14 });
});

test("a press elsewhere between two clicks ends the double-click", () => {
  const f = field("hold at marker");
  const x = 12 + 7 * 6;
  f.clickAt(x, 18);
  f.clickAt(5, 300);
  f.clickAt(x, 18);
  expect(f.sel()).toEqual({ start: 6, end: 6 });
});

test("dragging from a double-click selects whole words", () => {
  const f = field("hold at marker");
  f.clickAt(12 + 7 * 6, 18);
  f.pointer("pointerdown", 12 + 7 * 6, 18);
  f.pointer("pointermove", 12 + 7 * 10, 18);
  expect(f.sel()).toEqual({ start: 5, end: 14 });
  f.pointer("pointermove", 12 + 7, 18);
  expect(f.sel()).toEqual({ start: 0, end: 7 });
  f.pointer("pointerup", 12 + 7, 18);
});

test("copy, cut and paste use the selection", () => {
  const f = field("hold at marker");
  f.focus();
  f.key("ArrowLeft", { ...ctrl, ...shift });
  expect(f.clipboard("copy")).toBe("marker");
  expect(f.clipboard("cut")).toBe("marker");
  expect(f.value()).toBe("hold at ");
  f.clipboard("paste", "the\r\nbuoy");
  expect(f.value()).toBe("hold at thebuoy");
  f.key("z", { ...ctrl, code: "KeyZ" });
  expect(f.value()).toBe("hold at ");
  f.key("z", { ...ctrl, code: "KeyZ" });
  expect(f.value()).toBe("hold at marker");
  f.key("z", { ...ctrl, ...shift, code: "KeyZ" });
  f.key("y", { ...ctrl, code: "KeyY" });
  expect(f.value()).toBe("hold at thebuoy");
  // Nothing selected leaves the clipboard alone.
  expect(f.clipboard("copy", "kept")).toBe("kept");
});

test("undo removes about a word at a time", () => {
  const f = field("");
  f.focus();
  f.type("dock now");
  f.key("z", { ...ctrl, code: "KeyZ" });
  expect(f.value()).toBe("dock");
});

test("Backspace removes a whole emoji", () => {
  const f = field("ok 👨‍👩‍👧");
  f.focus();
  f.key("Backspace");
  expect(f.value()).toBe("ok ");
});

test("AltGr characters type, and unrelated shortcuts do not", () => {
  const f = field("");
  f.focus();
  f.key("€", {
    ctrlKey: true,
    altKey: true,
    getModifierState: (k: string) => k === "AltGraph",
  });
  f.key("p", { ...ctrl, code: "KeyP" });
  f.key("Shift");
  expect(f.value()).toBe("€");
});

test("a read-only field selects and copies but never changes", () => {
  const f = field("BX-7741", { readOnly: true });
  f.focus();
  f.type("x");
  f.key("Backspace");
  f.key("a", { ...ctrl, code: "KeyA" });
  expect(f.clipboard("cut")).toBe("BX-7741");
  f.clipboard("paste", "no");
  expect(f.value()).toBe("BX-7741");
});

test("a masked field draws bullets and keeps its value off the clipboard", () => {
  const f = field("secret", { masked: true });
  const drawn: string[] = [];
  (f.ui.ctx as { fillText: unknown }).fillText = (t: string) => drawn.push(t);
  f.focus();
  f.key("a", { ...ctrl, code: "KeyA" });
  expect(f.clipboard("copy")).toBe("");
  expect(drawn).toContain("••••••");
  expect(drawn).not.toContain("secret");
  f.type("x");
  expect(f.value()).toBe("x");
});

test("accept filters typed and pasted text", () => {
  const f = field("", { accept: (t) => t.replace(/\D/g, "") }, 6);
  f.focus();
  f.type("1a2");
  f.clipboard("paste", "4-5 678 9");
  expect(f.value()).toBe("124567");
});

test("deleting steps over separators a format puts back", () => {
  const format = (v: string) =>
    v.replace(/\W/g, "").replace(/(.{4})(?=.)/g, "$1-");
  const f = field(
    "ABCD-EFGH",
    { literal: (c) => c === "-" },
    20,
    undefined,
    format,
  );
  f.focus();
  for (let i = 0; i < 4; i++) f.key("ArrowLeft");
  f.key("Backspace");
  expect(f.value()).toBe("ABCE-FGH");
  expect(f.sel()).toEqual({ start: 3, end: 3 });
});

test("an owner that upper-cases keeps the caret in place", () => {
  const f = field("AC", {}, 20, undefined, (v) => v.toUpperCase());
  f.focus();
  f.key("ArrowLeft");
  f.type("bx");
  expect(f.value()).toBe("ABXC");
});

test("long single-line text scrolls to keep the caret visible", () => {
  const f = field("x".repeat(80));
  f.focus();
  const right = f.ui.textCaret("name")!.x;
  expect(right).toBeLessThanOrEqual(188);
  expect(right).toBeGreaterThan(100);
  f.key("Home");
  expect(f.ui.textCaret("name")!.x).toBe(12);
  // Dragging past the edge keeps extending.
  f.pointer("pointerdown", 100, 18);
  f.pointer("pointermove", 260, 18);
  f.paint();
  const once = f.sel()!.end;
  f.pointer("pointermove", 261, 18);
  f.paint();
  expect(f.sel()!.end).toBeGreaterThan(once);
  f.pointer("pointerup", 261, 18);
});

test("multi-line fields wrap, move by line and scroll", () => {
  const f = field("", { multiline: true, size: 15, lineHeight: 20 }, 2000, {
    x: 0,
    y: 0,
    w: 100,
    h: 76,
  });
  f.focus();
  f.type("one two three");
  f.key("Enter");
  f.type("four");
  expect(f.value()).toBe("one two three\nfour");
  // 76px of text is about ten glyphs: "one two ", "three", "four".
  f.key("ArrowUp");
  f.key("ArrowUp");
  expect(f.sel()!.start).toBe(4);
  f.key("End");
  expect(f.sel()!.start).toBe(7);
  f.key("ArrowDown");
  f.key("ArrowDown");
  f.key("ArrowDown");
  expect(f.sel()!.start).toBe(18);
  f.key("Home", ctrl);
  expect(f.sel()!.start).toBe(0);
  f.key("End", ctrl);
  for (let i = 0; i < 6; i++) f.key("Enter");
  // The caret is on the last line, and that line is inside the field.
  const caret = f.ui.textCaret("name")!;
  expect(caret.y + caret.h).toBeLessThanOrEqual(68);
  f.wheel(50, 30, -400);
  expect(f.ui.textCaret("name")!.y).toBeGreaterThan(76);
  f.type("x");
  expect(f.ui.textCaret("name")!.y).toBeLessThan(76);
});

test("Enter submits a composer and Shift+Enter adds a line", () => {
  const submit = vi.fn();
  const f = field("hi", { multiline: true, submitOnEnter: true, submit });
  f.focus();
  f.key("Enter", shift);
  expect(f.value()).toBe("hi\n");
  f.key("Enter");
  expect(submit).toHaveBeenCalledOnce();
});

test("a target field takes text while another control holds focus", () => {
  const f = field("BX");
  f.ui.setTextTarget("name");
  f.ui.focus = "after";
  f.paint();
  f.ui.insertText("7", "name");
  f.ui.editText("left", "name");
  f.ui.insertText("-", "name");
  expect(f.value()).toBe("BX-7");
  f.ui.editText("backspace", "name");
  expect(f.value()).toBe("BX7");
  expect(f.ui.editText("left", "missing")).toBe(false);
});

test("another record in the same field starts a fresh history", () => {
  const f = field("Wren");
  f.focus();
  f.type("!");
  f.set("Orion");
  f.key("z", { ...ctrl, code: "KeyZ" });
  expect(f.value()).toBe("Orion");
  f.type("?");
  expect(f.value()).toBe("Orion?");
});
