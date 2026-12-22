import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createColorField,
  createColorPicker,
  createGradientPicker,
  drawColorWheel,
  drawSwatchPicker,
} from "./color";
import {
  addGradientStop,
  formatHex,
  type Gradient,
  gradientColorAt,
  hsvToRgb,
  moveGradientStop,
  parseHex,
  readableOn,
  rememberColor,
  rgbToHsv,
} from "./color-math";
import { mount } from "./test-mount";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("colour values", () => {
  it("reads short, long and see-through hex, and refuses the rest", () => {
    expect(parseHex("abc")?.hex).toBe("#aabbcc");
    expect(parseHex(" #2A5BD7 ")?.rgb).toEqual([42, 91, 215]);
    expect(parseHex("#ffffff80")?.alpha).toBeCloseTo(0.5, 2);
    for (const bad of ["", "#12", "12345", "gggggg"])
      expect(parseHex(bad)).toBeUndefined();
    expect(formatHex([42, 91, 215])).toBe("#2a5bd7");
    expect(formatHex([0, 0, 0], 0.5)).toBe("#00000080");
  });
  it("converts to hue and back without drift", () => {
    for (const hex of ["#000000", "#ffffff", "#2a5bd7", "#cd2747", "#45e09f"]) {
      const { rgb } = parseHex(hex)!;
      expect(formatHex(hsvToRgb(rgbToHsv(rgb)))).toBe(hex);
    }
  });
  it("picks a readable mark and keeps recents unique", () => {
    expect(readableOn([255, 213, 96])).toBe("#000000");
    expect(readableOn([20, 20, 80])).toBe("#ffffff");
    expect(rememberColor(["a", "b", "c"], "b", 3)).toEqual(["b", "a", "c"]);
    expect(rememberColor(["a", "b", "c"], "d", 3)).toEqual(["d", "a", "b"]);
  });
});

describe("gradient stops", () => {
  const stops = [
    { color: "#000000", position: 0 },
    { color: "#ffffff", position: 100 },
  ];
  it("adds a stop in the colour already there", () => {
    expect(gradientColorAt(stops, 50)).toBe("#808080");
    const { stops: next, index } = addGradientStop(stops);
    expect(next[index]).toEqual({ color: "#808080", position: 50 });
  });
  it("keeps order when a stop passes its neighbour", () => {
    const three = addGradientStop(stops, 40).stops;
    const moved = moveGradientStop(three, 0, 70);
    expect(moved.stops.map((s) => s.position)).toEqual([40, 70, 100]);
    expect(moved.index).toBe(1);
  });
});

describe("swatches", () => {
  it("chooses by press and arrow key, and offers no paint", () => {
    let value: string | null = "#111111";
    const f = mount((ui) => (r) => {
      drawSwatchPicker(ui, "s", r, {
        label: "Trim",
        none: "Factory",
        value,
        swatches: [
          { color: "#111111", label: "Black" },
          { color: "#eeeeee", label: "White" },
        ],
        change: (v) => (value = v),
      });
    });
    f.click("s-2");
    expect(value).toBe("#eeeeee");
    f.focus("s-2");
    f.key("ArrowLeft");
    f.key("ArrowLeft");
    expect(value).toBeNull();
    expect(f.find("s-0").a11y?.selected).toBe(true);
  });
});

describe("colour picker", () => {
  const setup = (start = "#2a5bd7", alpha = false) => {
    const s = { value: start };
    const commit = vi.fn();
    const f = mount(
      (ui) => {
        const picker = createColorPicker(ui, "c");
        return (r) => {
          picker.draw(r, {
            label: "Hull",
            value: s.value,
            alpha,
            swatches: [{ color: "#cd2747", label: "Red" }],
            change: (v) => (s.value = v),
            commit,
          });
        };
      },
      { h: 460 },
    );
    return { f, s, commit };
  };
  it("drags over the spectrum and commits once", () => {
    const { f, s, commit } = setup();
    const r = f.find("c-area").rect;
    f.pointer("pointerdown", r.x + r.w - 1, r.y);
    f.paint();
    f.pointer("pointermove", r.x + r.w / 2, r.y);
    f.paint();
    f.pointer("pointermove", r.x, r.y);
    expect(s.value).toBe("#ffffff");
    expect(commit).not.toHaveBeenCalled();
    f.pointer("pointerup", r.x, r.y);
    expect(commit).toHaveBeenCalledOnce();
  });
  it("keeps the hue when the colour passes through grey", () => {
    const { f, s } = setup();
    f.focus("c-area");
    for (let i = 0; i < 25; i++) f.key("ArrowLeft");
    for (let i = 0; i < 16; i++) f.key("ArrowRight");
    const { h } = rgbToHsv(parseHex(s.value)!.rgb);
    expect(h).toBeGreaterThan(218);
    expect(h).toBeLessThan(226);
  });
  it("turns the hue and opacity rails with keys", () => {
    const { f, s } = setup("#ff0000", true);
    f.focus("c-hue");
    f.key("ArrowRight");
    expect(s.value).not.toBe("#ff0000");
    f.focus("c-alpha");
    f.key("Home");
    expect(s.value.slice(7)).toBe("00");
  });
  it("types a hex value, waits for a whole colour, and takes a short one on Enter", () => {
    const { f, s, commit } = setup();
    f.focus("c-hex");
    for (let i = 0; i < 7; i++) f.key("Backspace");
    f.type("#abc");
    expect(s.value).toBe("#2a5bd7");
    f.key("Enter");
    expect(s.value).toBe("#aabbcc");
    expect(commit).toHaveBeenCalled();
  });
  it("takes a swatch", () => {
    const { f, s } = setup();
    f.click("c-swatch-0");
    expect(s.value).toBe("#cd2747");
  });
  it("gives touch 44 px rails, and its height covers what it draws", () => {
    let used = 0,
      told = 0;
    const p = {
      label: "Hull",
      value: "#2a5bd7",
      alpha: true,
      swatches: Array.from({ length: 12 }, (_, i) => ({
        color: `#0000${10 + i}`,
        label: String(i),
      })),
      recent: ["#2a5bd7"],
      change: () => {},
    };
    const f = mount(
      (ui) => {
        const picker = createColorPicker(ui, "c");
        return (r) => {
          used = picker.draw(r, p);
          told = picker.height(p, r.w);
        };
      },
      { h: 460 },
    );
    expect(told).toBeGreaterThanOrEqual(used - 8);
    f.touch("c-hue");
    expect(f.find("c-hue").rect.h).toBe(44);
    expect(told).toBeGreaterThanOrEqual(used - 8);
  });
});

it("a colour field opens its picker and closes with Escape", () => {
  let value = "#2a5bd7";
  const f = mount((ui) => {
    const box = createColorField(ui, "f");
    return (r) =>
      box.draw(
        { ...r, h: 38 },
        {
          label: "Hull",
          value,
          change: (v) => (value = v),
        },
      );
  });
  f.click("f");
  expect(f.ui.focus).toBe("f-picker-area");
  f.key("ArrowUp");
  expect(value).not.toBe("#2a5bd7");
  f.key("Escape");
  expect(f.ui.focus).toBe("f");
});

it("a colour wheel reads hue from the top and amount from the centre", () => {
  let value = { hue: 0, amount: 0 };
  const f = mount(
    (ui) => (r) =>
      drawColorWheel(
        ui,
        "w",
        { ...r, w: 160, h: 182 },
        {
          label: "Light",
          value,
          change: (v) => (value = v),
        },
      ),
  );
  const r = f.find("w").rect;
  f.clickAt(r.x + r.w - 2, r.y + r.h / 2);
  expect(value.hue).toBeCloseTo(90, 0);
  expect(value.amount).toBe(1);
  f.focus("w");
  f.key("ArrowRight");
  expect(value.hue).toBeGreaterThan(90);
});

describe("gradient picker", () => {
  const setup = () => {
    const s = {
      value: {
        kind: "linear",
        angle: 90,
        stops: [
          { color: "#000000", position: 0 },
          { color: "#ffffff", position: 100 },
        ],
      } as Gradient,
    };
    const f = mount((ui) => {
      const g = createGradientPicker(ui, "g");
      return (r) => {
        g.draw(r, {
          label: "Plume",
          value: s.value,
          change: (v) => (s.value = v),
        });
      };
    });
    return { f, s };
  };
  it("adds, moves and removes stops, and always keeps two", () => {
    const { f, s } = setup();
    expect(f.find("g-remove").disabled).toBe(true);
    f.click("g-add");
    expect(s.value.stops.map((q) => q.position)).toEqual([0, 50, 100]);
    f.focus("g-stop-1");
    f.key("ArrowRight");
    expect(s.value.stops[1].position).toBeGreaterThan(50);
    f.key("Delete");
    expect(s.value.stops).toHaveLength(2);
    f.key("Delete");
    expect(s.value.stops).toHaveLength(2);
  });
  it("switches to radial", () => {
    const { f, s } = setup();
    f.click("g-kind-radial");
    expect(s.value.kind).toBe("radial");
  });
});
