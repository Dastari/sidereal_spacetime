import { afterEach, describe, expect, it, vi } from "vitest";
import type { CanvasUI } from "../../toolkit";
import { kitFixture } from "../test-fixture";
import { composerTrigger, createComposer, parseChat } from "./composer";
import { drawField } from "./field";
import {
  drawCoordinatesField,
  drawCreditsField,
  drawDurationField,
  drawHeadingField,
  drawNumberField,
  drawPercentField,
  drawTimeField,
  type Position,
} from "./number-fields";
import { matchSuggestions, type Suggestion } from "./suggestions";
import { createTagField } from "./tag-field";
import {
  drawAddressField,
  drawCodeField,
  drawCopyField,
  drawEmailField,
  drawInlineEdit,
  drawPasswordField,
  drawPatternField,
  drawSearchBox,
  drawTextArea,
  drawTextField,
} from "./text-fields";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const row = { x: 20, y: 20, w: 320 };
/** Mount one field with a live value, plus a button to move focus to. */
function mount<T>(
  value: T,
  draw: (ui: CanvasUI, value: T, change: (value: T) => void) => unknown,
  size?: [number, number],
) {
  const f = kitFixture(...(size ?? [])),
    seen: T[] = [];
  const state = { value };
  f.ui.draw = () => {
    f.ui.modal = true;
    draw(f.ui, state.value, (next) => {
      state.value = next;
      seen.push(next);
    });
    f.ui.button("away", "Away", { x: 20, y: 500, w: 90, h: 32 }, () => {});
  };
  f.paint();
  return Object.assign(f, { state, seen });
}
const described = (f: ReturnType<typeof kitFixture>, id: string) =>
  f.find(id).a11y?.description;

describe("field wrapper", () => {
  it("reports the height its message needs and keeps the row still", () => {
    const { ui } = kitFixture();
    const height = (extra: object, w = 320) =>
      drawField(
        ui,
        "a",
        { ...row, w },
        { label: "Name", ...extra },
        36,
        () => {},
      );
    const rest = height({});
    expect(height({ hint: "Short" })).toBe(rest);
    expect(height({ error: "Short" })).toBe(rest);
    expect(
      height({ error: "A much longer message ".repeat(4) }),
    ).toBeGreaterThan(rest);
    expect(height({ layout: "bare" })).toBe(36);
    expect(height({ layout: "inline" }, 420)).toBe(rest - 20);
    // Too narrow for a label beside the control.
    expect(height({ layout: "inline" }, 300)).toBe(rest);
  });

  it("describes state for a screen reader and blocks a disabled field", () => {
    const f = mount("Wren", (ui, value, change) =>
      drawTextField(ui, "n", row, {
        label: "Name",
        value,
        change,
        required: true,
        error: "Already taken",
        disabled: true,
      }),
    );
    expect(described(f, "n")).toBe("Required. Already taken");
    f.click("n");
    f.type("x");
    expect(f.seen).toEqual([]);
  });

  it("holds the value still while the server answers", () => {
    const f = mount("Wren", (ui, value, change) =>
      drawTextField(ui, "n", row, {
        label: "Name",
        value,
        change,
        pending: true,
        clearable: true,
      }),
    );
    f.click("n");
    f.type("x");
    f.click("n-clear");
    expect(f.state.value).toBe("Wren");
  });
});

describe("text fields", () => {
  it("clears with the button and with Escape", () => {
    const f = mount("ice", (ui, value, change) =>
      drawSearchBox(ui, "s", row, { value, change }),
    );
    f.click("Clear");
    expect(f.state.value).toBe("");
    expect(f.ui.focus).toBe("s");
    expect(f.has("s-clear")).toBe(false);
    f.type("ore");
    f.key("Escape");
    expect(f.state.value).toBe("");
  });

  it("grows a text area with its text, then scrolls", () => {
    let used = 0;
    const f = mount("one", (ui, value, change) => {
      used = drawTextArea(ui, "t", row, {
        label: "Notes",
        value,
        change,
        rows: 2,
        maxRows: 4,
      });
    });
    const start = used;
    f.click("t");
    for (let i = 0; i < 2; i++) f.key("Enter");
    expect(f.state.value).toBe("one\n\n");
    expect(used).toBe(start + 21);
    for (let i = 0; i < 6; i++) f.key("Enter");
    expect(used).toBe(start + 42);
    expect(f.find("t").wheel).toBeDefined();
  });

  it("hides a password, reveals it on request and keeps it off the clipboard", () => {
    const f = mount("hunter2x", (ui, value, change) =>
      drawPasswordField(ui, "p", row, { label: "Password", value, change }),
    );
    f.click("p");
    f.key("a", { ctrlKey: true, code: "KeyA" });
    expect(f.clipboard("copy")).toBe("");
    expect(f.find("p").edit?.masked).toBe(true);
    f.click("Show");
    expect(f.find("p").edit?.masked).toBe(false);
    expect(f.ui.focus).toBe("p");
    f.click("Hide");
    expect(f.find("p").edit?.masked).toBe(true);
  });

  it("notes Caps Lock while a password is typed", () => {
    const f = mount("", (ui, value, change) =>
      drawPasswordField(ui, "p", row, { label: "Password", value, change }),
    );
    f.click("p");
    f.key("A", { getModifierState: () => true });
    expect(described(f, "p")).toBe("Caps Lock is on");
    f.key("b", { getModifierState: () => false });
    expect(described(f, "p")).toBeUndefined();
  });

  it("waits until focus leaves before it checks an email", () => {
    const f = mount("", (ui, value, change) =>
      drawEmailField(ui, "e", row, { label: "Email", value, change }),
    );
    f.click("e");
    f.type("pilot");
    expect(described(f, "e")).toBeUndefined();
    f.click("away");
    expect(described(f, "e")).toContain("Enter an email");
    f.click("e");
    f.key("End");
    f.type("@GMIAL.com");
    f.click("away");
    expect(f.state.value).toBe("pilot@gmial.com");
    f.click("Use pilot@gmail.com");
    expect(f.state.value).toBe("pilot@gmail.com");
  });

  it("splits a pasted address into host and port", () => {
    const f = mount({ host: "", port: "" }, (ui, value, change) =>
      drawAddressField(ui, "h", row, { label: "Relay", ...value, change }),
    );
    f.click("h-port");
    f.clipboard("paste", "wss://relay.example:4433/feed");
    expect(f.state.value).toEqual({ host: "relay.example", port: "4433" });
  });

  it("adds the fixed characters of a pattern while typing and deleting", () => {
    const f = mount("", (ui, value, change) =>
      drawPatternField(ui, "r", row, {
        label: "Registry",
        pattern: "AA-9999-A",
        value,
        change,
      }),
    );
    f.click("r");
    f.type("ky7741b9");
    expect(f.state.value).toBe("KY-7741-B");
    f.key("Backspace");
    expect(f.state.value).toBe("KY-7741");
    for (let i = 0; i < 4; i++) f.key("Backspace");
    expect(f.state.value).toBe("KY");
  });

  it("copies without revealing a secret", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.useFakeTimers();
    const f = mount("kst_4f91", (ui, value) =>
      drawCopyField(ui, "k", row, { label: "Fleet key", value, secret: true }),
    );
    expect(f.find("k").edit?.masked).toBe(true);
    f.click("Copy Fleet key");
    await vi.advanceTimersByTimeAsync(0);
    f.paint();
    expect(writeText).toHaveBeenCalledWith("kst_4f91");
    expect(f.find("k-copy").label).toBe("Copied");
    await vi.advanceTimersByTimeAsync(2000);
    f.paint();
    expect(f.find("k-copy").label).toBe("Copy Fleet key");
    writeText.mockRejectedValue(new Error("denied"));
    f.click("k-copy");
    await vi.advanceTimersByTimeAsync(0);
    f.paint();
    expect(f.find("k-copy").label).toBe("Could not copy");
  });
});

describe("one-time code", () => {
  const code = (complete = vi.fn()) => ({
    complete,
    ...mount("", (ui, value, change) =>
      drawCodeField(ui, "c", row, { label: "Code", value, change, complete }),
    ),
  });
  it("completes once every box is filled", () => {
    const f = code();
    f.click("c-box-0");
    f.type("4a4");
    expect(f.state.value).toBe("44");
    f.type("7190");
    expect(f.state.value).toBe("447190");
    expect(f.complete).toHaveBeenCalledTimes(1);
  });
  it("takes a whole pasted message and replaces one box at a time", () => {
    const f = code();
    f.click("c-box-0");
    f.clipboard("paste", "Your code: 447190.");
    expect(f.state.value).toBe("447190");
    f.click("c-box-2");
    f.type("55");
    expect(f.state.value).toBe("445590");
    f.key("ArrowLeft");
    f.key("ArrowLeft");
    f.type("8");
    expect(f.state.value).toBe("448590");
  });
});

describe("rename in place", () => {
  const rename = () =>
    mount("Wren", (ui, value, commit) =>
      drawInlineEdit(
        ui,
        "r",
        { ...row, h: 38 },
        {
          label: "Ship name",
          value,
          commit,
          validate: (v) => (v.length < 3 ? "Too short" : undefined),
        },
      ),
    );
  it("replaces the selected name and saves on Enter", () => {
    const f = rename();
    f.click("r");
    f.type("Heron");
    expect(f.seen).toEqual([]);
    f.key("Enter");
    expect(f.seen).toEqual(["Heron"]);
    expect(f.find("r").edit).toBeUndefined();
  });
  it("restores on Escape, refuses a bad name and saves when focus leaves", () => {
    const f = rename();
    f.click("r");
    f.type("X");
    f.key("Enter");
    expect(f.find("r").edit).toBeDefined();
    f.key("Escape");
    expect(f.state.value).toBe("Wren");
    f.key("F2");
    f.type("Osprey");
    f.click("away");
    expect(f.state.value).toBe("Osprey");
  });
});

describe("value fields", () => {
  const number = (extra: object = {}) =>
    mount<number | null>(6, (ui, value, change) =>
      drawNumberField(ui, "n", row, {
        label: "Berths",
        min: 1,
        max: 24,
        value,
        change,
        ...extra,
      }),
    );
  it("steps with buttons and arrow keys and stops at its limits", () => {
    const f = number();
    f.click("Increase Berths");
    expect(f.state.value).toBe(7);
    f.click("n");
    f.key("ArrowDown");
    f.key("ArrowUp", { shiftKey: true });
    expect(f.state.value).toBe(10);
    f.key("PageUp");
    f.key("PageUp");
    expect(f.state.value).toBe(24);
    expect(f.find("n-more").disabled).toBe(true);
  });
  it("reports only good values while typing, then corrects on leaving", () => {
    const f = number();
    f.click("n");
    f.key("a", { ctrlKey: true, code: "KeyA" });
    f.type("240");
    expect(f.seen).toEqual([2, 24]);
    expect(described(f, "n")).toBe("Enter 1 to 24");
    f.click("away");
    expect(f.state.value).toBe(24);
    f.click("n");
    f.key("a", { ctrlKey: true, code: "KeyA" });
    f.type("x");
    expect(described(f, "n")).toBe("Enter a number");
    f.click("away");
    expect(f.state.value).toBe(24);
    expect(described(f, "n")).toBeUndefined();
  });
  it("can be emptied only when that is allowed", () => {
    for (const clearable of [false, true]) {
      const f = number({ clearable });
      f.click("n");
      f.key("a", { ctrlKey: true, code: "KeyA" });
      f.key("Backspace");
      f.click("away");
      expect(f.state.value).toBe(clearable ? null : 6);
    }
  });
  it("repeats while a stepper is held and changes by dragging the grip", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const f = number({ scrub: true });
    const { x, y } = f.find("n-more").rect;
    f.pointer("pointerdown", x + 5, y + 5);
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(i ? 70 : 420);
      f.paint();
    }
    f.pointer("pointerup", x + 5, y + 5);
    f.paint();
    expect(f.state.value).toBe(15);
    vi.advanceTimersByTime(1000);
    f.paint();
    expect(f.state.value).toBe(15);
    f.drag("n-scrub", -30, 0);
    expect(f.state.value).toBe(9);
  });
  it("keeps the base unit behind each notation", () => {
    const cases: [typeof drawCreditsField, number, string, number][] = [
      [drawCreditsField, 100, "12.5k", 12500],
      [drawPercentField, 0.5, "35", 0.35],
      [drawDurationField, 60, "1h 30m", 5400],
      [drawHeadingField as typeof drawCreditsField, 10, "-90", 270],
      [drawTimeField as typeof drawCreditsField, 10, "9:30pm", 1290],
    ];
    for (const [draw, start, text, want] of cases) {
      const f = mount<number | null>(start, (ui, value, change) =>
        draw(ui, "v", row, { label: "Value", value, change }),
      );
      f.click("v");
      f.key("a", { ctrlKey: true, code: "KeyA" });
      f.type(text);
      f.click("away");
      expect(f.state.value).toBe(want);
    }
  });
  it("wraps time and heading instead of stopping", () => {
    const f = mount<number | null>(355, (ui, value, change) =>
      drawHeadingField(ui, "v", row, { label: "Heading", value, change }),
    );
    f.click("v");
    f.key("PageUp");
    expect(f.state.value).toBe(0);
    f.key("ArrowDown");
    expect(f.state.value).toBe(359);
  });
  it("fills both coordinates from one paste and keeps the heading", () => {
    const f = mount<Position>(
      { x: 0, y: 0, heading: 90 },
      (ui, value, change) =>
        drawCoordinatesField(
          ui,
          "p",
          { ...row, w: 520 },
          {
            label: "Waypoint",
            value,
            change,
            heading: true,
          },
        ),
    );
    f.click("p-y");
    f.key("a", { ctrlKey: true, code: "KeyA" });
    f.clipboard("paste", "X 1,240 Y -88");
    expect(f.state.value).toEqual({ x: 1240, y: -88, heading: 90 });
    f.click("p");
    f.key("a", { ctrlKey: true, code: "KeyA" });
    f.type("1.5 km");
    f.click("away");
    expect(f.state.value).toEqual({ x: 1500, y: -88, heading: 90 });
  });
});

const names: Suggestion[] = [
  { id: "ore", label: "Iron ore" },
  { id: "plate", label: "Iron plate" },
  { id: "ice", label: "Water ice", disabled: true },
  { id: "wire", label: "Copper wire" },
];
describe("tags", () => {
  const tags = (extra: object = {}) => {
    let field: ReturnType<typeof createTagField>;
    return mount<string[]>(["convoy"], (ui, value, change) =>
      (field ??= createTagField(ui, "t")).draw(row, {
        label: "Tags",
        value,
        change,
        ...extra,
      }),
    );
  };
  it("adds on Enter, comma and leaving, and removes with Backspace or a click", () => {
    const f = tags();
    f.click("t");
    f.type("ore");
    f.key("Enter");
    f.type("ice,");
    f.type("gas");
    f.click("away");
    expect(f.state.value).toEqual(["convoy", "ore", "ice", "gas"]);
    f.click("Remove ore");
    f.key("Backspace");
    expect(f.state.value).toEqual(["convoy", "ice"]);
  });
  it("turns a pasted list into tags and refuses repeats and extras", () => {
    const f = tags({ max: 3 });
    f.click("t");
    f.clipboard("paste", "ore\nice\n");
    expect(f.state.value).toEqual(["convoy", "ore", "ice"]);
    f.type("gas,");
    expect(f.state.value).toHaveLength(3);
    expect(described(f, "t")).toBe("No more than 3");
    f.key("Backspace");
    f.type("ORE");
    f.key("Enter");
    expect(f.state.value).toEqual(["convoy", "ore"]);
  });
  it("picks from its list by keyboard and by pointer while typing continues", () => {
    const f = tags({ suggestions: names, closed: true });
    f.click("t");
    f.type("iron");
    expect(f.has("t-option-ore")).toBe(true);
    f.key("ArrowDown");
    f.key("Enter");
    expect(f.state.value).toEqual(["convoy", "Iron plate"]);
    expect(f.ui.focus).toBe("t");
    f.type("iron");
    f.click("t-option-ore");
    expect(f.state.value).toEqual(["convoy", "Iron plate", "Iron ore"]);
    f.type("wa");
    f.key("Enter");
    expect(f.state.value).toHaveLength(3);
    f.key("Escape");
    expect(f.has("t-option-ice")).toBe(false);
  });
});

describe("chat composer", () => {
  const chat = (extra: object = {}) => {
    const send = vi.fn();
    let box: ReturnType<typeof createComposer>;
    const f = mount("", (ui, value, change) =>
      (box ??= createComposer(ui, "c")).draw(
        { ...row, y: 300 },
        {
          value,
          change,
          people: names,
          commands: [{ id: "hail", label: "hail" }],
          send: (text: string) => {
            send(text);
            change("");
          },
          ...extra,
        },
      ),
    );
    return Object.assign(f, { send });
  };
  it("sends on Enter, adds a line on Shift+Enter and recalls the last message", () => {
    const f = chat();
    f.click("c");
    f.key("Enter");
    expect(f.send).not.toHaveBeenCalled();
    f.type("Hold");
    f.key("Enter", { shiftKey: true });
    f.type("fast");
    f.key("Enter");
    expect(f.send).toHaveBeenCalledWith("Hold\nfast");
    expect(f.state.value).toBe("");
    f.key("ArrowUp");
    expect(f.state.value).toBe("Hold\nfast");
    f.key("ArrowDown");
    expect(f.state.value).toBe("");
  });
  it("completes a mention without sending", () => {
    const f = chat();
    f.click("c");
    f.type("ask @cop");
    expect(f.has("c-option-wire")).toBe(true);
    f.key("Enter");
    expect(f.state.value).toBe("ask @Copper-wire ");
    expect(f.send).not.toHaveBeenCalled();
  });
  it("offers commands only at the start and from its button", () => {
    const f = chat();
    f.click("Insert a command");
    expect(f.state.value).toBe("/");
    f.click("c-option-hail");
    expect(f.state.value).toBe("/hail ");
    expect(composerTrigger("go /ha", 6)).toBeUndefined();
    expect(composerTrigger("mail a@b", 8)).toBeUndefined();
  });
  it("keeps the text when it is refused, and never sends while pending", () => {
    const f = chat({ pending: true });
    f.state.value = "Hello";
    f.paint();
    f.click("Send");
    f.click("c");
    f.key("Enter");
    expect(f.send).not.toHaveBeenCalled();
    expect(f.state.value).toBe("Hello");
  });
});

describe("chat marks and matching", () => {
  it("reads only its small set of marks and leaves the rest as typed", () => {
    expect(
      parseChat("**Go** to `B2` with @Ilse, see https://example.com <b>x</b>"),
    ).toEqual([
      { kind: "strong", text: "Go" },
      { kind: "text", text: " to " },
      { kind: "code", text: "B2" },
      { kind: "text", text: " with " },
      { kind: "mention", text: "@Ilse" },
      { kind: "text", text: ", see " },
      { kind: "link", text: "https://example.com" },
      { kind: "text", text: " <b>x</b>" },
    ]);
    expect(parseChat("2 ** 3 ** 4 a@b.example")).toEqual([
      { kind: "text", text: "2 ** 3 ** 4 a@b.example" },
    ]);
  });
  it("puts matches at the start first", () => {
    expect(matchSuggestions(names, "i").map((s) => s.id)).toEqual([
      "ore",
      "plate",
      "ice",
      "wire",
    ]);
    expect(matchSuggestions(names, "zzz")).toEqual([]);
  });
});
