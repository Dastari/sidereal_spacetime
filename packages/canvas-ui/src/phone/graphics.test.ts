import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { QUALITY, type QualityControls } from "@sidereal/render/render-quality";
import { drawGraphicsMenu } from "../graphics-menu";
import { kitFixture, touchScreen } from "../kit/test-fixture";
import * as phone from "./index";
import { entryLayout } from "../entry-layout";

beforeEach(touchScreen);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("expands a graphics group and selects a preset with touch-sized actions", () => {
  const f = kitFixture(390, 844);
  const q: QualityControls = {
    value: QUALITY.high,
    pending: false,
    queued: false,
    scale: 1,
    change: vi.fn(),
    find: vi.fn(),
  };
  f.ui.phone = phone;
  f.ui.draw = () =>
    drawGraphicsMenu(
      f.ui,
      { x: 18, y: 0, w: 354 },
      undefined,
      undefined,
      undefined,
      "all",
      undefined,
      undefined,
      undefined,
      q,
    );
  f.paint();
  f.click("graphics-preset-low");
  expect(q.change).toHaveBeenCalledWith(QUALITY.low);
  expect(f.has("graphics-renderScale-next")).toBe(false);
  f.click("graphics-section-Resolution");
  expect(f.find("graphics-renderScale-previous").rect.h).toBeGreaterThanOrEqual(
    48,
  );
  f.click("graphics-renderScale-previous");
  expect(q.change).toHaveBeenCalledTimes(2);
});
it("keeps the background preview clear of the choices at both orientations", () => {
  for (const [w, h] of [
    [844, 390],
    [390, 844],
    [640, 900],
  ]) {
    const f = kitFixture(w, h);
    f.ui.phone = phone;
    f.paint();
    const l = entryLayout(w, h, true);
    phone.storySpace(f.ui, l, true);
    const { left, free, bar } = l;
    expect(left.x >= free.x + free.w + 8 || left.y >= free.y + free.h + 8).toBe(
      true,
    );
    expect(left.y + left.h + 8).toBeLessThanOrEqual(bar.y);
    expect(left.h).toBeGreaterThanOrEqual(200);
  }
});
