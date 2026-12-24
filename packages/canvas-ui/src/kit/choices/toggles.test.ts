import { afterEach, describe, expect, it, vi } from "vitest";
import { mount } from "./test-mount";
import {
  drawCheckbox,
  drawCheckboxGroup,
  drawChips,
  drawRadioGroup,
  drawSegmented,
  drawSwitch,
  drawToggleGroup,
  layoutChips,
} from "./toggles";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("checkbox and switch", () => {
  it("toggles by mouse and by keyboard, and reports a mixed value", () => {
    let checked: boolean | "mixed" = "mixed";
    const f = mount((ui) => (r) => {
      drawCheckbox(ui, "doors", r, {
        label: "Lock doors",
        checked,
        change: (v) => (checked = v),
      });
    });
    expect(f.find("doors").a11y?.valueText).toBe("partly selected");
    f.click("doors");
    expect(checked).toBe(true);
    f.focus("doors");
    f.key(" ");
    expect(checked).toBe(false);
  });
  it("ignores presses while disabled or pending", () => {
    const change = vi.fn();
    const f = mount((ui) => (r) => {
      drawCheckbox(ui, "a", r, {
        label: "A",
        checked: false,
        disabled: true,
        reason: "Crew inside",
        change,
      });
      drawSwitch(
        ui,
        "b",
        { ...r, y: r.y + 60 },
        { label: "B", on: true, pending: true, change },
      );
    });
    f.click("a");
    f.click("b");
    expect(change).not.toHaveBeenCalled();
    expect(f.find("a").a11y?.description).toBe("Crew inside");
  });
  it("switches on and off", () => {
    let on = false;
    const f = mount((ui) => (r) => {
      drawSwitch(ui, "assist", r, {
        label: "Assist",
        on,
        change: (v) => (on = v),
      });
    });
    f.click("assist");
    expect(on).toBe(true);
    f.focus("assist");
    f.key("Enter");
    expect(on).toBe(false);
  });
  it("shows its word only while it is off", () => {
    let on = true;
    const words: string[] = [];
    const f = mount((ui) => (r) => {
      const text = vi.spyOn(ui, "text");
      drawSwitch(ui, "drive", r, {
        label: "Drive",
        offText: "Off",
        on,
        change: (v) => (on = v),
      });
      words.splice(0, 99, ...text.mock.calls.map((c) => String(c[0])));
      text.mockRestore();
    });
    expect(words).not.toContain("Off");
    f.click("drive");
    expect(words).toContain("Off");
  });
  it("gives touch a 44 px row", () => {
    const f = mount((ui) => (r) => {
      drawSwitch(ui, "assist", r, { label: "A", on: false, change: () => {} });
    });
    expect(f.find("assist").rect.h).toBeLessThan(44);
    f.touch("assist");
    expect(f.find("assist").rect.h).toBeGreaterThanOrEqual(44);
  });
});

describe("checkbox group", () => {
  const setup = (start: string[]) => {
    const box = { value: start };
    const f = mount((ui) => (r) => {
      drawCheckboxGroup(ui, "alerts", r, {
        all: "All alerts",
        value: box.value,
        change: (v) => (box.value = v),
        options: [
          { value: "hull", label: "Hull" },
          { value: "air", label: "Air" },
          { value: "call", label: "Calls", disabled: true },
        ],
      });
    });
    return { f, box };
  };
  it("selects all permitted options, then none", () => {
    const { f, box } = setup(["hull"]);
    expect(f.find("alerts-all").a11y?.checked).toBeUndefined();
    f.click("alerts-all");
    expect([...box.value].sort()).toEqual(["air", "hull"]);
    expect(f.find("alerts-all").a11y?.checked).toBe(true);
    f.click("alerts-all");
    expect(box.value).toEqual([]);
  });
  it("keeps a disabled option that is already chosen", () => {
    const { f, box } = setup(["call"]);
    f.click("alerts-all");
    expect([...box.value].sort()).toEqual(["air", "call", "hull"]);
    f.click("alerts-all");
    expect(box.value).toEqual(["call"]);
  });
});

describe("radio group", () => {
  const setup = (cards: boolean) => {
    const s = { value: "a" };
    const f = mount(
      (ui) => (r) =>
        void drawRadioGroup(ui, "view", r, {
          label: "View",
          cards,
          value: s.value,
          change: (v) => (s.value = v),
          options: [
            { value: "a", label: "First", description: "One" },
            { value: "x", label: "Locked", disabled: true },
            { value: "b", label: "Second", description: "Two" },
          ],
        }),
      { w: 600 },
    );
    return { f, s };
  };
  it.each([false, true])("arrow keys skip disabled (cards: %s)", (cards) => {
    const { f, s } = setup(cards);
    f.click("view-b");
    expect(s.value).toBe("b");
    f.focus("view-b");
    f.key(cards ? "ArrowLeft" : "ArrowUp");
    expect(s.value).toBe("a");
    expect(f.ui.focus).toBe("view-a");
    f.click("view-x");
    expect(s.value).toBe("a");
  });
  it("is one Tab stop and entry lands on the chosen option", () => {
    const { f } = setup(false);
    const grids = f.ui.hits
      .filter((h) => h.id.startsWith("view-"))
      .map((h) => h.grid);
    expect(new Set(grids).size).toBe(1);
    f.click("view-b");
    f.ui.focus = "";
    f.key("Tab");
    expect(f.ui.focus).toBe("view-b");
  });
});

describe("segmented control", () => {
  const options = [
    { value: "one", label: "Precision", count: 12 },
    { value: "two", label: "Cruise", count: 3 },
    { value: "three", label: "Combat", count: 4 },
  ];
  const setup = (w: number, icons = false) => {
    const s = { value: "one" };
    const f = mount(
      (ui) => (r) =>
        drawSegmented(
          ui,
          "mode",
          { ...r, h: 38 },
          {
            label: "Mode",
            value: s.value,
            options: icons
              ? options.map((o) => ({ ...o, icon: () => {} }))
              : options,
            change: (v) => (s.value = v),
          },
        ),
      { w },
    );
    return { f, s };
  };
  it("chooses by press and by arrow key", () => {
    const { f, s } = setup(500);
    f.click("mode-two");
    expect(s.value).toBe("two");
    f.focus("mode-two");
    f.key("ArrowRight");
    expect(s.value).toBe("three");
    expect(f.find("mode-three").a11y?.selected).toBe(true);
  });
  it("drops counts, then shows icons, then becomes a list", () => {
    const drawn = (w: number, icons: boolean) => {
      const { f } = setup(w, icons);
      const text = vi.spyOn(f.ui, "text");
      f.paint();
      return {
        segments: f.has("mode-one"),
        words: text.mock.calls.map((c) => c[0]),
      };
    };
    expect(drawn(500, false).words).toContain("12");
    const tight = drawn(240, false);
    expect(tight.segments).toBe(true);
    expect(tight.words).not.toContain("12");
    expect(tight.words).toContain("Precision");
    const icons = drawn(150, true);
    expect(icons.segments).toBe(true);
    expect(icons.words).not.toContain("Precision");
    expect(drawn(150, false).segments).toBe(false);
  });
});

describe("toggle group", () => {
  it("turns several on independently", () => {
    let value: string[] = ["a"];
    const f = mount(
      (ui) => (r) =>
        drawToggleGroup(
          ui,
          "layers",
          { ...r, h: 40 },
          {
            label: "Layer",
            value,
            change: (v) => (value = v),
            options: [
              { value: "a", label: "A" },
              { value: "b", label: "B" },
            ],
          },
        ),
    );
    f.click("layers-b");
    expect(value).toEqual(["a", "b"]);
    f.focus("layers-a");
    f.key("Enter");
    expect(value).toEqual(["b"]);
    f.key("ArrowRight");
    expect(f.ui.focus).toBe("layers-b");
    expect(value).toEqual(["b"]);
  });
});

describe("chips", () => {
  it("folds what does not fit and keeps room for the count", () => {
    const fit = layoutChips([80, 80, 80, 80], 220, 1);
    expect(fit.at).toHaveLength(2);
    expect(fit.hidden).toBe(2);
    expect(fit.moreAt).toEqual({ x: 172, line: 0 });
    expect(layoutChips([80, 80], 220, 1).hidden).toBe(0);
    // A chip wider than the line is cut to it, not lost.
    expect(layoutChips([400], 220, 1).at[0].w).toBe(220);
    const wrapped = layoutChips([80, 80, 80, 80], 220);
    expect(wrapped.lines).toBe(2);
    expect(wrapped.hidden).toBe(0);
  });
  it("removes by cross and by Delete, and focus moves to the neighbour", () => {
    let tags = ["Ore", "Grade A", "Lot 4"];
    const f = mount((ui) => (r) => {
      drawChips(ui, "tags", r, {
        label: "Filter",
        items: tags.map((t) => ({ value: t, label: t })),
        remove: (v) => (tags = tags.filter((t) => t !== v)),
      });
    });
    f.click("tags-Ore-remove");
    expect(tags).toEqual(["Grade A", "Lot 4"]);
    f.focus("tags-Grade A");
    f.key("Delete");
    expect(tags).toEqual(["Lot 4"]);
    expect(f.ui.focus).toBe("tags-Lot 4");
  });
  it("works as filters and leaves disabled ones alone", () => {
    const press = vi.fn();
    const f = mount((ui) => (r) => {
      drawChips(ui, "kind", r, {
        label: "Kind",
        selected: ["a"],
        press,
        items: [
          { value: "a", label: "A" },
          { value: "b", label: "B", count: 1204 },
          { value: "c", label: "C", disabled: true },
        ],
      });
    });
    expect(f.find("kind-a").a11y?.checked).toBe(true);
    // The exact number is announced although the chip shows 999+.
    expect(f.find("kind-b").label).toContain("1204");
    f.click("kind-b");
    f.click("kind-c");
    expect(press.mock.calls).toEqual([["b"]]);
  });
});
