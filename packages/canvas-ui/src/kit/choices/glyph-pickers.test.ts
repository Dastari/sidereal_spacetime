import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createIconPicker,
  createReactionBar,
  drawRating,
  iconCatalogue,
  reactionCatalogue,
} from "./glyph-pickers";
import { createQuantityPicker, halfOf } from "./quantity";
import { mount } from "./test-mount";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("icon picker", () => {
  const setup = () => {
    const s = { value: null as string | null };
    const f = mount((ui) => {
      const p = createIconPicker<string>(ui, "i");
      return (r) =>
        p.draw(
          { ...r, h: 38 },
          {
            label: "Icon",
            options: iconCatalogue,
            value: s.value,
            change: (v) => (s.value = v),
          },
        );
    });
    return { f, s };
  };
  it("finds an icon by name and takes it with Enter", () => {
    const { f, s } = setup();
    f.click("i");
    expect(f.ui.focus).toBe("i-search");
    f.type("shield");
    f.key("Enter");
    expect(s.value).toBe("shield");
    expect(f.ui.hasOverlay()).toBe(false);
  });
  it("moves through the grid with arrows, and takes a press", () => {
    const { f, s } = setup();
    f.click("i");
    f.key("ArrowDown");
    expect(f.ui.focus).toBe("i-grid");
    f.key("ArrowRight");
    f.key("Enter");
    expect(s.value).toBe(iconCatalogue[1].value);
    f.click("i");
    f.click(`i-grid-${iconCatalogue[0].value}`);
    expect(s.value).toBe(iconCatalogue[0].value);
  });
  it("has a distinct value and name for every glyph", () => {
    for (const set of [iconCatalogue, reactionCatalogue]) {
      expect(new Set(set.map((o) => o.value)).size).toBe(set.length);
      expect(new Set(set.map((o) => o.label)).size).toBe(set.length);
    }
  });
});

describe("reactions", () => {
  it("adds from the panel and withdraws from the chip", () => {
    const toggle = vi.fn();
    const f = mount((ui) => {
      const bar = createReactionBar(ui, "r");
      return (r) => {
        bar.draw(r, {
          label: "Reactions",
          options: reactionCatalogue,
          reactions: [{ value: "confirm", count: 4, mine: true }],
          toggle,
        });
      };
    });
    expect(f.find("r-confirm").a11y?.checked).toBe(true);
    f.click("r-confirm");
    f.click("r-add");
    f.key("ArrowRight");
    f.key("Enter");
    expect(toggle.mock.calls.map((c) => c[0])).toEqual([
      "confirm",
      reactionCatalogue[1].value,
    ]);
    expect(f.ui.hasOverlay()).toBe(false);
  });
  it("cannot be pressed when read only", () => {
    const f = mount((ui) => {
      const bar = createReactionBar(ui, "r");
      return (r) => {
        bar.draw(r, {
          label: "Reactions",
          options: reactionCatalogue,
          reactions: [{ value: "confirm", count: 4 }],
        });
      };
    });
    expect(f.has("r-confirm")).toBe(false);
    expect(f.has("r-add")).toBe(false);
  });
});

describe("rating", () => {
  const setup = (step: 1 | 0.5) => {
    const s = { value: 4 as number | null };
    const f = mount(
      (ui) => (r) =>
        drawRating(
          ui,
          "s",
          { ...r, h: 30 },
          {
            label: "Service",
            value: s.value,
            step,
            clearable: true,
            change: (v) => (s.value = v),
          },
        ),
    );
    return { f, s };
  };
  it("takes the pressed star, and the same star again clears it", () => {
    const { f, s } = setup(1);
    const r = f.find("s").rect;
    f.clickAt(r.x + r.w * 0.5, r.y + 15);
    expect(s.value).toBe(3);
    f.clickAt(r.x + r.w * 0.5, r.y + 15);
    expect(s.value).toBeNull();
  });
  it("uses half steps, digits and arrows", () => {
    const { f, s } = setup(0.5);
    const r = f.find("s").rect;
    f.clickAt(r.x + r.w * 0.45, r.y + 15);
    expect(s.value).toBe(2.5);
    f.focus("s");
    f.key("ArrowRight");
    expect(s.value).toBe(3);
    f.key("5");
    f.key("ArrowRight");
    expect(s.value).toBe(5);
  });
});

describe("quantity", () => {
  const setup = (max: number, start = 1) => {
    const s = { value: start };
    const f = mount((ui) => {
      const q = createQuantityPicker(ui, "q");
      return (r) => {
        q.draw(r, {
          label: "Move",
          value: s.value,
          max,
          change: (v) => (s.value = v),
        });
      };
    });
    return { f, s };
  };
  it("takes half rounded up, all and the minimum", () => {
    expect(halfOf(1, 1)).toBe(1);
    expect(halfOf(1, 7)).toBe(4);
    const { f, s } = setup(7);
    f.click("q-half");
    expect(s.value).toBe(4);
    f.click("q-all");
    expect(s.value).toBe(7);
    f.click("q-min");
    expect(s.value).toBe(1);
  });
  it("types an amount and does not send one above the limit", () => {
    const { f, s } = setup(240, 5);
    f.focus("q");
    f.key("Backspace");
    f.type("90");
    expect(s.value).toBe(90);
    f.type("0");
    expect(s.value).toBe(90);
    f.key("Backspace");
    expect(s.value).toBe(90);
  });
  it("moves with its slider", () => {
    const { f, s } = setup(100, 10);
    f.focus("q-slider");
    f.key("ArrowRight");
    expect(s.value).toBe(11);
    f.key("End");
    expect(s.value).toBe(100);
  });
  it("offers nothing for an empty stack", () => {
    const { f, s } = setup(0, 0);
    f.click("q-all");
    expect(s.value).toBe(0);
    expect(f.find("q-all").disabled).toBe(true);
  });
});
