import { afterEach, expect, test, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawLockPanel, lockPanelHeight } from "./lock-panel";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test("the lock sends only a displayed action and removes stale hits on a warning", () => {
  const f = kitFixture(360, 640),
    send = vi.fn();
  const p = {
    target: "test",
    label: "Door",
    grade: 3,
    status: "NOW · 2 / 4",
    actions: ["Pulse", "Stop"],
  };
  f.ui.draw = () =>
    drawLockPanel(
      f.ui,
      { x: 12, y: 20, w: 260, h: lockPanelHeight(p) },
      p,
      send,
    );
  f.paint();
  const r = f.find("Pulse").rect;
  f.click("Pulse");
  expect(send).toHaveBeenCalledWith("Pulse");
  Object.assign(p, {
    target: "notice",
    grade: 0,
    status: "Leave now",
    actions: [],
  });
  f.paint();
  f.clickAt(r.x + r.w / 2, r.y + r.h / 2);
  expect(send).toHaveBeenCalledTimes(1);
  // Who noticed stands above what to do.
  const one = lockPanelHeight(p);
  p.status = "A drone saw you · Private area · Please leave";
  expect(lockPanelHeight(p)).toBeGreaterThan(one);
});
