import { beforeEach, expect, it } from "vitest";
import { pageScale } from "./scale";
it("leaves steering targets in place and enlarges open pages", () => {
  for (const s of [1, 1.25, 1.5]) {
    expect(pageScale(s, false)).toBe(1);
    expect(pageScale(s, true)).toBe(s);
  }
  expect(pageScale(0.75, true)).toBe(1);
});
import { afterEach, vi } from "vitest";
import * as phone from "./index";
import { kitFixture, touchScreen } from "../kit/test-fixture";

beforeEach(touchScreen);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("keeps page size choices reachable after rotating, then restores the world controls", () => {
  const f = kitFixture(667, 375),
    ui = f.ui;
  ui.phone = phone;
  ui.phonePage = true;
  ui.draw = () => {
    phone.sizeSetting(
      ui,
      phone.frame(ui, { title: "Display", id: "size" }, () => {}),
      (v) => (ui.scale = v),
    );
  };
  for (const [w, h, scale] of [
    [667, 375, 1.25],
    [390, 844, 1.5],
    [667, 375, 1],
  ]) {
    Object.assign(ui.canvas, { clientWidth: w, clientHeight: h });
    f.paint();
    const a = f.find("phone-size-" + scale * 100 + "%").rect;
    const x = (a.x + a.w / 2) * ui.scale,
      y = (a.y + a.h / 2) * ui.scale;
    expect(x).toBeLessThan(w);
    expect(y).toBeLessThan(h);
    expect(a.w * ui.scale).toBeGreaterThanOrEqual(48);
    expect(f.find("size-close").rect.h * ui.scale).toBeGreaterThanOrEqual(48);
    f.pointer("pointerdown", x, y);
    f.pointer("pointerup", x, y);
    f.paint();
    expect(ui.scale).toBe(scale);
    ui.phonePage = false;
    expect(ui.scale).toBe(1);
    ui.phonePage = true;
  }
});
