import { afterEach, it, expect, vi } from "vitest";
import { kitFixture, touchScreen } from "../test-fixture";
import { phoneSize } from "../../phone/layout";
import * as phone from "../../phone";
import { safeRect, frame } from "./frame";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("keeps a touch page clear of the cutout and home bar on rotation", () => {
  expect(phoneSize(1024, 768)).toBe(false);
  for (const [w, h] of [
    [844, 390],
    [390, 844],
    [932, 430],
    [667, 375],
  ]) {
    expect(phoneSize(w, h)).toBe(true);
    const bounds = { x: 0, y: 0, w, h };
    const r = safeRect(bounds, 1, { top: 47, bottom: 34, left: 59, right: 0 });
    expect(r.x).toBeGreaterThanOrEqual(67);
    expect(r.y + r.h).toBeLessThanOrEqual(h - 40);
  }
});
it("returns through the same Back target after rotation", () => {
  const f = kitFixture(844, 390),
    back = vi.fn();
  f.ui.draw = () => {
    frame(f.ui, { id: "test", title: "Cargo" }, back);
  };
  f.paint();
  Object.assign(f.ui.canvas, { clientWidth: 390, clientHeight: 844 });
  f.paint();
  expect(f.find("test-close").rect.h).toBeGreaterThanOrEqual(48);
  f.click("Back");
  expect(back).toHaveBeenCalledOnce();
});

it("keeps SETTINGS readable beside Reset at 100%, 125% and 150% with word-sized tools", () => {
  touchScreen();
  for (const scale of [1, 1.25, 1.5]) {
    const f = kitFixture(390, 844);
    f.ui.phone = phone;
    f.ui.phonePage = true;
    f.ui.scale = scale;
    const cut: string[] = [];
    const drawn: string[] = [];
    f.ui.screen = {
      least: 11,
      cut: (text) => {
        cut.push(text);
      },
    };
    // Realistic proportional width based on the active canvas font size.
    f.ui.ctx.measureText = ((text: string) => {
      const px = Number.parseFloat(
        /(\d+(?:\.\d+)?)px/.exec(String(f.ui.ctx.font))?.[1] ?? "16",
      );
      return { width: text.length * px * 0.62 } as TextMetrics;
    }) as CanvasRenderingContext2D["measureText"];
    const fillText = f.ui.ctx.fillText.bind(f.ui.ctx);
    f.ui.ctx.fillText = ((text: string, x: number, y: number, max?: number) => {
      drawn.push(text);
      fillText(text, x, y, max);
    }) as CanvasRenderingContext2D["fillText"];
    f.ui.draw = () => {
      frame(
        f.ui,
        {
          id: "system-menu",
          title: "Settings",
          headerAction: {
            id: "settings-reset",
            label: "Reset page",
            compactLabel: "Reset",
            onActivate() {},
          },
        },
        () => {},
      );
    };
    f.paint();
    const back = f.find("system-menu-close").rect;
    const reset = f.find("settings-reset").rect;
    expect(drawn, `SETTINGS shown at ${scale * 100}%`).toContain("SETTINGS");
    expect(cut, `SETTINGS not cut at ${scale * 100}%`).not.toContain(
      "SETTINGS",
    );
    expect(reset.h, `Reset height at ${scale * 100}%`).toBeGreaterThanOrEqual(
      44,
    );
    expect(reset.w, `Reset width at ${scale * 100}%`).toBeLessThan(110);
    expect(reset.x).toBeGreaterThan(back.x + back.w);
    expect(reset.x + reset.w).toBeLessThanOrEqual(f.ui.width);
  }
});
