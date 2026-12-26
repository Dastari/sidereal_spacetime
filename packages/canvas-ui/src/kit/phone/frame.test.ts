import { afterEach, it, expect, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { phoneSize } from "../../phone/layout";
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
