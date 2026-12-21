import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasInputOptions } from "../../toolkit";
import { kitFixture } from "../test-fixture";
import {
  createFileDrop,
  formatBytes,
  sortFiles,
  type FileDropProps,
} from "./file-drop";
import { createOnScreenKeyboard, keyboardRows } from "./on-screen-keyboard";
import {
  bindingConflicts,
  drawFindBar,
  drawKeybindField,
  drawSettingRow,
  findMatches,
} from "./settings";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const row = { x: 20, y: 20, w: 320 };

describe("setting row", () => {
  it("puts the control beside its name, or below when narrow", () => {
    const { ui } = kitFixture();
    const at: number[][] = [];
    const draw = (w: number) =>
      drawSettingRow(
        ui,
        "s",
        { ...row, w },
        {
          label: "Camera shake",
          description: "Movement of the view when the hull is hit",
          control: (r) => at.push([r.x, r.w]),
        },
      );
    const wide = draw(600);
    const narrow = draw(300);
    expect(at).toEqual([
      [400, 220],
      [20, 300],
    ]);
    expect(narrow).toBeGreaterThan(wide);
  });
  it("offers a way back to the default", () => {
    const f = kitFixture(),
      reset = vi.fn();
    f.ui.draw = () => {
      f.ui.modal = true;
      drawSettingRow(
        f.ui,
        "s",
        { ...row, w: 600 },
        {
          label: "Volume",
          reset,
          control: () => {},
        },
      );
    };
    f.paint();
    f.click("Reset Volume to its default");
    expect(reset).toHaveBeenCalled();
  });
});

describe("find bar", () => {
  it("finds every place in order", () => {
    expect(findMatches(["Bay two, bay 2", "dock"], "BAY")).toEqual([
      { line: 0, start: 0, end: 3 },
      { line: 0, start: 9, end: 12 },
    ]);
    expect(findMatches(["dock"], "  ")).toEqual([]);
    expect(findMatches(["aaaa"], "a", 3)).toHaveLength(3);
  });
  it("moves with Enter and its buttons, wraps, and closes on Escape", () => {
    const f = kitFixture(),
      close = vi.fn();
    let current = 0,
      query = "bay";
    f.ui.draw = () => {
      f.ui.modal = true;
      drawFindBar(f.ui, "f", row, {
        query,
        change: (q) => (query = q),
        total: query === "bay" ? 3 : 0,
        current,
        go: (i) => (current = i),
        close,
      });
    };
    f.paint();
    f.click("f");
    f.key("Enter");
    expect(current).toBe(1);
    f.key("Enter", { shiftKey: true });
    f.key("Enter", { shiftKey: true });
    expect(current).toBe(2);
    f.click("Next match");
    expect(current).toBe(0);
    expect(f.ui.focus).toBe("f");
    f.key("End");
    f.type("s");
    expect(f.find("f-next").disabled).toBe(true);
    expect(f.find("f").a11y?.description).toBe("No matches");
    f.key("Escape");
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe("shortcut capture", () => {
  function mount(extra: object = {}, start: string | null = "KeyR") {
    const f = kitFixture();
    const state = { value: start };
    const shortcut = vi.fn(() => false);
    f.ui.shortcut = shortcut;
    f.ui.draw = () => {
      f.ui.modal = true;
      drawKeybindField(f.ui, "k", row, {
        label: "Reload",
        value: state.value,
        change: (v) => (state.value = v),
        ...extra,
      });
      f.ui.button("away", "Away", { x: 20, y: 400, w: 90, h: 32 }, () => {});
    };
    f.paint();
    return { ...f, state, shortcut };
  }
  it("records one key, even Tab, and gives no key to the game meanwhile", () => {
    const f = mount();
    f.key("Tab");
    f.key("Enter");
    f.key("Tab");
    expect(f.state.value).toBe("Tab");
    expect(f.ui.focus).toBe("k");
    f.shortcut.mockClear();
    f.click("k");
    f.key("Shift", { code: "ShiftLeft" });
    expect(f.state.value).toBe("ShiftLeft");
    expect(f.shortcut).not.toHaveBeenCalled();
  });
  it("cancels on Escape, on leaving and after a while", () => {
    const f = mount();
    f.click("k");
    f.key("Escape");
    f.key("t", { code: "KeyT" });
    f.click("k");
    f.click("away");
    f.key("t", { code: "KeyT" });
    f.click("k");
    f.advance(9000);
    f.paint();
    f.key("t", { code: "KeyT" });
    expect(f.state.value).toBe("KeyR");
  });
  it("waits for the main key of a chord", () => {
    const f = mount({ chords: true });
    f.click("k");
    f.key("Control", { code: "ControlLeft", ctrlKey: true });
    expect(f.state.value).toBe("KeyR");
    f.key("k", { code: "KeyK", ctrlKey: true, shiftKey: true });
    expect(f.state.value).toBe("Ctrl+Shift+KeyK");
  });
  it("records mouse buttons and the wheel, but not a double click", () => {
    const f = mount({ mouse: true });
    f.click("k");
    f.click("k");
    expect(f.state.value).toBe("KeyR");
    f.advance(500);
    f.click("k");
    expect(f.state.value).toBe("MouseLeft");
    f.click("k");
    const { x, y } = f.find("k").rect;
    f.wheel(x + 40, y + 10, -100);
    expect(f.state.value).toBe("WheelUp");
    f.click("k");
    f.pointer("pointerdown", x + 40, y + 10, { button: 2 });
    f.paint();
    expect(f.state.value).toBe("MouseRight");
  });
  it("records a controller button after the opening press is released", async () => {
    const pad = { buttons: [{ pressed: true }, { pressed: false }] };
    vi.stubGlobal("navigator", { getGamepads: () => [pad, null] });
    const f = mount({ gamepad: true }, "Pad5");
    f.click("k");
    await Promise.resolve();
    expect(f.state.value).toBe("Pad5");
    pad.buttons[0].pressed = false;
    f.paint();
    pad.buttons[1].pressed = true;
    f.paint();
    await Promise.resolve();
    expect(f.state.value).toBe("Pad1");
  });
  it("clears only where that is allowed", () => {
    const kept = mount();
    kept.key("Tab");
    kept.key("Delete");
    expect(kept.state.value).toBe("KeyR");
    const f = mount({ clearable: true });
    f.key("Tab");
    f.key("Delete");
    expect(f.state.value).toBeNull();
  });
  it("reports which actions share a binding", () => {
    const shared = bindingConflicts({
      reload: ["KeyR", null],
      dock: ["KeyG", "KeyR"],
      map: ["KeyM", null],
    });
    expect([...shared]).toEqual([
      ["reload", ["dock"]],
      ["dock", ["reload"]],
    ]);
  });
});

describe("file drop", () => {
  const file = (name: string, size = 2000) => ({ name, size }) as File;
  it("says why a file is refused", () => {
    const { taken, refused } = sortFiles(
      [
        file("wren.json"),
        file("a.png"),
        file("big.json", 9e6),
        file("0.json", 0),
        file("b.json"),
      ],
      { accept: [".json"], maxSize: 5e6, maxFiles: 2, held: 1 },
    );
    expect(taken.map((f) => f.name)).toEqual(["wren.json"]);
    expect(refused).toEqual([
      "a.png is not .json",
      "big.json is 9 MB, over the 5 MB limit",
      "0.json is empty",
      "No more than 2 files",
    ]);
    expect(formatBytes(1500)).toBe("1.5 KB");
    expect(formatBytes(48)).toBe("48 B");
  });
  function mount(extra: Partial<FileDropProps> = {}) {
    const f = kitFixture(),
      add = vi.fn(),
      remove = vi.fn(),
      choose = vi.fn();
    const drop = createFileDrop(f.ui, "d");
    f.ui.draw = () => {
      f.ui.modal = true;
      drop.draw(row, {
        label: "Blueprint",
        files: [],
        accept: [".json"],
        add,
        remove,
        choose,
        ...extra,
      });
    };
    f.paint();
    const send = (
      type: string,
      x: number,
      y: number,
      files = [file("wren.json")],
    ) => {
      const e = {
        dataTransfer: { types: ["Files"], files, dropEffect: "" },
        preventDefault: vi.fn(),
      };
      f.pointer(type, x, y, e);
      f.paint();
      return e;
    };
    return { ...f, add, remove, choose, send, drop };
  }
  it("takes a drop on the zone only, and never lets the browser open the file", () => {
    const f = mount();
    const outside = f.send("dragover", 700, 500);
    expect(outside.dataTransfer.dropEffect).toBe("none");
    f.send("drop", 700, 500);
    expect(f.add).not.toHaveBeenCalled();
    expect(f.send("dragover", 100, 90).dataTransfer.dropEffect).toBe("copy");
    const dropped = f.send("drop", 100, 90);
    expect(dropped.preventDefault).toHaveBeenCalled();
    expect(f.add).toHaveBeenCalledTimes(1);
    f.send("drop", 100, 90, [file("a.png")]);
    expect(f.add).toHaveBeenCalledTimes(1);
    expect(f.find("d").a11y?.description).toContain("a.png is not .json");
    expect(f.drop.accepts(100, 90)).toBe(true);
    expect(f.drop.accepts(700, 90)).toBe(false);
  });
  it("opens a chooser, lists files and removes them", () => {
    const f = mount({ files: [{ id: "1", name: "wren.json", size: 2000 }] });
    f.click("d");
    expect(f.choose).toHaveBeenCalled();
    f.click("Remove wren.json");
    expect(f.remove).toHaveBeenCalledWith("1");
    expect(
      mount({ files: [{ id: "1", name: "a" }], maxFiles: 1 }).has("d"),
    ).toBe(false);
  });
  it("ignores drops while it is disabled", () => {
    const f = mount({ disabled: true });
    f.send("drop", 100, 90);
    f.click("d");
    expect(f.add).not.toHaveBeenCalled();
    expect(f.choose).not.toHaveBeenCalled();
  });
});

describe("on-screen keyboard", () => {
  function mount(
    options: CanvasInputOptions = {},
    initial = "",
    size: [number, number] = [960, 640],
  ) {
    const f = kitFixture(...size);
    const state = { value: initial };
    const keyboard = createOnScreenKeyboard(f.ui);
    f.ui.draw = () => {
      f.ui.modal = true;
      f.ui.input(
        "name",
        "Name",
        state.value,
        { x: 10, y: 10, w: 240, h: 36 },
        (v) => (state.value = v),
        40,
        options,
      );
      keyboard.draw();
    };
    f.paint();
    keyboard.open("name");
    f.paint();
    return { ...f, state, keyboard };
  }
  it("gives every row of a layout the same width", () => {
    for (const kind of [
      "text",
      "email",
      "url",
      "search",
      "numeric",
      "decimal",
      "tel",
    ] as const)
      for (const page of ["letters", "symbols"] as const)
        for (const multiline of [false, true]) {
          const widths = keyboardRows(kind, page, multiline).map((r) =>
            r.reduce((sum, k) => sum + k.w, 0),
          );
          expect(new Set(widths).size).toBe(1);
        }
  });
  it("types with the pointer, with one capital first, then locks shift", () => {
    const f = mount();
    f.click("W");
    f.click("r");
    f.click("e");
    f.click("Backspace");
    expect(f.state.value).toBe("Wr");
    f.click("Shift");
    f.click("Shift on");
    f.click("E");
    f.click("N");
    f.click("Caps lock on");
    f.click("Space");
    f.click("2");
    expect(f.state.value).toBe("WrEN 2");
  });
  it("types with arrows and Enter as a controller does, and returns to the field", () => {
    const f = mount({}, "a");
    expect(f.ui.focus).toBe("keyboard-1-0");
    f.key("ArrowRight");
    f.key("Enter");
    f.key("ArrowDown");
    f.key("Enter");
    // Left from the first key goes round to the last.
    f.key("ArrowLeft");
    f.key("ArrowLeft");
    f.key("Enter");
    expect(f.state.value).toBe("aws'");
    f.key("Escape");
    expect(f.keyboard.isOpen()).toBe(false);
    expect(f.ui.focus).toBe("name");
    f.type("x");
    expect(f.state.value).toBe("aws'x");
  });
  it("keeps a real keyboard working and moves the caret", () => {
    const f = mount({}, "ab");
    f.type("c");
    f.key("Backspace");
    f.click("Left");
    f.type("X");
    expect(f.state.value).toBe("aXb");
  });
  it("fits the field: digits for numbers, a new line for long text", () => {
    const numbers = mount({ keyboard: "numeric" });
    expect(numbers.has("keyboard-0-3")).toBe(false);
    numbers.click("7");
    expect(numbers.state.value).toBe("7");
    const long = mount({ multiline: true }, "one");
    long.click("New line");
    expect(long.state.value).toBe("one\n");
  });
  it("fits a phone, closes with its field and refuses a read-only one", () => {
    const f = mount({}, "", [320, 568]);
    for (const hit of f.ui.hits.filter((h) => h.grid)) {
      expect(hit.rect.x).toBeGreaterThanOrEqual(0);
      expect(hit.rect.x + hit.rect.w).toBeLessThanOrEqual(320);
    }
    f.ui.draw = () => {
      f.ui.modal = true;
      f.keyboard.draw();
    };
    f.paint();
    expect(f.keyboard.isOpen()).toBe(false);
    expect(f.ui.textTarget()).toBe("");
    expect(mount({ readOnly: true }).keyboard.isOpen()).toBe(false);
  });
});
