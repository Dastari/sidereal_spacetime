import { afterEach, describe, expect, it, vi } from "vitest";
import {
  catchDetent,
  drawAngleDial,
  drawKnob,
  drawPad2D,
  drawThrottle,
  wrapDegrees,
} from "./dials";
import {
  drawFaderBank,
  drawRangeSlider,
  drawSlider,
  drawVerticalSlider,
  formatValue,
  rebalance,
  sliderKey,
  snapValue,
} from "./sliders";
import { mount } from "./test-mount";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const press = (key: string, shiftKey = false) => ({ key, shiftKey });

describe("scale", () => {
  it("snaps from the minimum, reaches both ends and avoids float noise", () => {
    expect(snapValue(7, { min: 5, max: 26, step: 4 })).toBe(9);
    expect(snapValue(25.9, { min: 5, max: 26, step: 4 })).toBe(25);
    expect(snapValue(99, { min: 5, max: 26, step: 4 })).toBe(26);
    expect(snapValue(0.31, { min: 0, max: 1, step: 0.1 })).toBe(0.3);
    expect(snapValue(NaN, { min: 2, max: 4 })).toBe(2);
    expect(snapValue(50.26, { step: 5 }, true)).toBe(50.5);
  });
  it("reads keys, with fine and large steps", () => {
    const s = { min: 0, max: 100, step: 5 };
    expect(sliderKey(press("ArrowRight"), 50, s)).toBe(55);
    expect(sliderKey(press("ArrowDown", true), 50, s)).toBe(49.5);
    expect(sliderKey(press("PageUp"), 20, s)).toBe(70);
    expect(sliderKey(press("Home"), 50, s)).toBe(0);
    expect(sliderKey(press("End"), 50, s)).toBe(100);
    expect(sliderKey(press("a"), 50, s)).toBeUndefined();
  });
  it("formats with a unit", () => {
    expect(formatValue({ unit: "kW" }, 12.50000001)).toBe("12.5\u2009kW");
  });
});

describe("slider", () => {
  const setup = (extra: object = {}) => {
    const s = { value: 50 };
    const commit = vi.fn();
    const f = mount((ui) => (r) => {
      drawSlider(
        ui,
        "s",
        { ...r, w: 216 },
        {
          label: "Volume",
          value: s.value,
          change: (v) => (s.value = v),
          commit,
          ...extra,
        },
      );
    });
    return { f, s, commit };
  };
  it("jumps to a press and drags from there, committing once", () => {
    const { f, s, commit } = setup();
    const r = f.find("s").rect;
    const y = r.y + r.h / 2;
    f.pointer("pointerdown", r.x + 8 + 150, y);
    expect(s.value).toBe(75);
    f.paint();
    f.pointer("pointermove", r.x + 8 + 170, y);
    f.paint();
    f.pointer("pointermove", r.x + 8 + 180, y);
    expect(s.value).toBe(90);
    expect(commit).not.toHaveBeenCalled();
    f.pointer("pointerup", r.x + 8 + 180, y);
    expect(commit.mock.calls).toEqual([[90]]);
  });
  it("does not nudge when the handle itself is pressed", () => {
    const { f, s } = setup();
    const r = f.find("s").rect;
    f.clickAt(r.x + 8 + 104, r.y + r.h / 2);
    expect(s.value).toBe(50);
  });
  it("moves a tenth as far with Shift held", () => {
    const listeners: ((e: object) => void)[] = [];
    const s = { value: 50 };
    const f = mount((ui) => {
      const add = window.addEventListener;
      vi.stubGlobal("window", {
        ...window,
        addEventListener: (name: string, fn: (e: object) => void) => {
          if (name === "pointermove") listeners.push(fn);
          add(name, fn as never);
        },
      });
      return (r) => {
        drawSlider(
          ui,
          "s",
          { ...r, w: 216 },
          {
            label: "Volume",
            value: s.value,
            change: (v) => (s.value = v),
          },
        );
      };
    });
    const r = f.find("s").rect;
    const x = r.x + 8 + 100,
      y = r.y + r.h / 2;
    f.pointer("pointerdown", x, y);
    for (const fn of listeners) fn({ shiftKey: true });
    f.pointer("pointermove", x + 40, y);
    expect(s.value).toBe(52);
    for (const fn of listeners) fn({ shiftKey: false });
    f.pointer("pointermove", x + 60, y);
    expect(s.value).toBe(62);
    f.pointer("pointerup", x + 60, y);
  });
  it("answers keys only with focus and refuses when disabled", () => {
    const { f, s, commit } = setup();
    f.focus("s");
    f.key("ArrowRight");
    f.key("ArrowUp", { shiftKey: true });
    expect(s.value).toBe(51.1);
    expect(commit).toHaveBeenCalledTimes(2);
    const off = setup({ disabled: true, reason: "Offline" });
    off.f.click("s");
    off.f.focus("s");
    off.f.key("ArrowRight");
    expect(off.s.value).toBe(50);
    expect(off.f.find("s").a11y?.description).toBe("Offline");
  });
  it("takes gamepad directions through its grid", () => {
    const { f, s } = setup();
    expect(f.find("s").grid?.key("ArrowLeft")).toBe(true);
    expect(s.value).toBe(49);
  });
});

describe("range slider", () => {
  const setup = () => {
    const s = { value: [20, 60] as [number, number] };
    const f = mount((ui) => (r) => {
      drawRangeSlider(
        ui,
        "r",
        { ...r, w: 216 },
        {
          label: "Range",
          value: s.value,
          step: 5,
          gap: 10,
          change: (v) => (s.value = v),
        },
      );
    });
    return { f, s };
  };
  it("keeps the handles apart", () => {
    const { f, s } = setup();
    f.focus("r-low");
    f.key("End");
    expect(s.value).toEqual([50, 60]);
    f.focus("r-high");
    f.key("Home");
    expect(s.value).toEqual([50, 60]);
    f.key("ArrowRight");
    expect(s.value).toEqual([50, 65]);
  });
  it("moves the nearer handle to a press on the track", () => {
    const { f, s } = setup();
    const r = f.find("r-track").rect;
    f.clickAt(r.x + 8 + 180, r.y + r.h / 2);
    expect(s.value).toEqual([20, 90]);
    f.clickAt(r.x + 8 + 10, r.y + r.h / 2);
    expect(s.value).toEqual([5, 90]);
  });
});

describe("faders", () => {
  it("shares a change out in proportion and always keeps the total", () => {
    expect(rebalance([30, 30, 25, 15], 0, 50, 100)).toEqual([50, 21, 18, 11]);
    const locked = [false, false, false, true];
    const next = rebalance([30, 30, 25, 15], 0, 100, 100, locked);
    expect(next).toEqual([85, 0, 0, 15]);
    // Back from zero there is no proportion to follow, so share evenly.
    expect(rebalance(next, 0, 45, 100, locked)).toEqual([45, 20, 20, 15]);
    for (let v = 0; v <= 100; v++) {
      const sum = rebalance([33, 33, 34], 1, v, 100);
      expect(sum[0] + sum[1] + sum[2]).toBe(100);
    }
  });
  it("moves with the keyboard, honours locks and stops when nothing can absorb", () => {
    let values = [40, 40, 20];
    const locked = new Set<string>(["c"]);
    const f = mount(
      (ui) => (r) =>
        drawFaderBank(ui, "p", r, {
          total: 100,
          channels: ["a", "b", "c"].map((id, i) => ({
            id,
            label: id,
            value: values[i],
            locked: locked.has(id),
          })),
          change: (v) => (values = v),
          lock: (id, on) => void (on ? locked.add(id) : locked.delete(id)),
        }),
    );
    f.focus("p-a");
    f.key("ArrowUp");
    expect(values).toEqual([41, 39, 20]);
    f.click("p-c");
    expect(values).toEqual([41, 39, 20]);
    f.click("p-b-lock");
    expect(locked.has("b")).toBe(true);
    // Everything else is locked, so this share cannot change either.
    expect(f.find("p-a").disabled).toBe(true);
  });
  it("drags a vertical slider upwards", () => {
    let value = 50;
    const f = mount(
      (ui) => (r) =>
        drawVerticalSlider(
          ui,
          "v",
          { ...r, w: 80, h: 156 },
          {
            label: "Lights",
            value,
            change: (v) => (value = v),
          },
        ),
    );
    f.drag("v", 0, -30);
    expect(value).toBe(80);
  });
});

describe("dials", () => {
  it("turns a knob, resets it with a double press and with Delete", () => {
    let value = 40;
    const f = mount(
      (ui) => (r) =>
        drawKnob(
          ui,
          "k",
          { ...r, w: 100, h: 120 },
          {
            label: "Gain",
            value,
            reset: 25,
            change: (v) => (value = v),
          },
        ),
    );
    f.drag("k", 0, -17);
    expect(value).toBe(50);
    f.advance(1000);
    f.click("k");
    expect(value).toBe(50);
    f.click("k");
    expect(value).toBe(25);
    f.focus("k");
    f.key("ArrowUp");
    expect(value).toBe(26);
    f.key("Delete");
    expect(value).toBe(25);
  });
  it("points a heading dial at the pointer and wraps past north", () => {
    expect(wrapDegrees(-10)).toBe(350);
    let value = 0;
    const f = mount(
      (ui) => (r) =>
        drawAngleDial(
          ui,
          "h",
          { ...r, w: 120, h: 140 },
          {
            label: "Heading",
            value,
            change: (v) => (value = v),
          },
        ),
    );
    const b = f.find("h").rect;
    f.clickAt(b.x + b.w - 6, b.y + b.h / 2);
    expect(value).toBe(90);
    // The middle would swing the needle, so it is ignored.
    f.clickAt(b.x + b.w / 2 + 1, b.y + b.h / 2);
    expect(value).toBe(90);
    value = 0;
    f.focus("h");
    f.key("ArrowLeft");
    expect(value).toBe(359);
    f.key("PageUp");
    expect(value).toBe(14);
  });
  it("catches a throttle on its stops", () => {
    const stops = [{ value: 0 }, { value: 50 }];
    expect(catchDetent(51, stops, 2)).toBe(50);
    expect(catchDetent(54, stops, 2)).toBe(54);
    let value = 0;
    const f = mount(
      (ui) => (r) =>
        drawThrottle(ui, "t", r, {
          label: "Thrust",
          value,
          min: -50,
          max: 100,
          detents: stops,
          change: (v) => (value = v),
        }),
      { h: 300 },
    );
    f.focus("t");
    f.key("ArrowUp");
    expect(value).toBeGreaterThan(0);
    f.key("Home");
    expect(value).toBe(-50);
  });
  it("moves a pad on two axes and springs back", () => {
    let value = { x: 0, y: 0 };
    const seen: { x: number; y: number }[] = [];
    const f = mount(
      (ui) => (r) =>
        drawPad2D(ui, "p", r, {
          label: "Stick",
          value,
          sprung: true,
          round: true,
          change: (v) => seen.push((value = v)),
        }),
    );
    f.drag("p", 500, -500);
    const far = seen.reduce((n, v) => Math.max(n, Math.hypot(v.x, v.y)), 0);
    expect(far).toBeCloseTo(1, 1);
    expect(seen[0].x).toBeGreaterThan(0);
    expect(seen[0].y).toBeGreaterThan(0);
    expect(value).toEqual({ x: 0, y: 0 });
    f.focus("p");
    f.key("ArrowLeft");
    f.key("ArrowUp");
    expect(value).toEqual({ x: -0.05, y: 0.05 });
    f.key("Home");
    expect(value).toEqual({ x: 0, y: 0 });
  });
});
