import { afterEach, it, expect, vi } from "vitest";
import { kitFixture } from "../test-fixture";
import { pads } from "../../phone/play";
import { thumbButton } from "./thumb";
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it("mirrors both thumb zones in the safe area", () => {
  const area = { x: 50, y: 10, w: 734, h: 350 };
  const right = pads(area, false, 1),
    left = pads(area, true, 1);
  expect(right.fire.x + left.fire.x + left.fire.w).toBe(834);
  expect(right.stick.x + left.stick.x).toBe(834);
});
it("cancels the hold on a short tap", () => {
  vi.useFakeTimers();
  const f = kitFixture(),
    tap = vi.fn(),
    hold = vi.fn();
  f.ui.draw = () =>
    thumbButton(
      f.ui,
      "pick",
      "Pick",
      "hand",
      { x: 10, y: 10, w: 65, h: 60 },
      tap,
      { hold },
    );
  f.paint();
  f.click("Pick");
  vi.advanceTimersByTime(500);
  expect(tap).toHaveBeenCalledOnce();
  expect(hold).not.toHaveBeenCalled();
});
