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
      { x: 12, y: 20, w: 260, h: lockPanelHeight(f.ui, p, 260) },
      p,
      send,
    );
  f.paint();
  const r = f.find("Pulse").rect;
  f.click("Pulse");
  expect(send).toHaveBeenCalledWith("Pulse");
  Object.assign(p, {
    grade: 0,
    status: "Leave now",
    actions: [],
  });
  f.paint();
  f.clickAt(r.x + r.w / 2, r.y + r.h / 2);
  expect(send).toHaveBeenCalledTimes(1);
});

test("only ready rows act and a short view resets to Pulse after scrolling", () => {
  const f = kitFixture(800, 480),
    send = vi.fn();
  const panel = {
    target: "desk",
    label: "Computer",
    grade: 2,
    status: "Locked",
    actions: ["Bypass", "Use card", "Automatic", "Sign in", "Issue card"],
    advice: [
      {
        action: "Use card",
        enabled: false,
        detail: "Hold a matching key card",
        requirement: "",
        warning: "",
      },
      {
        action: "Sign in",
        enabled: true,
        detail: "Staff access",
        requirement: "",
        warning: "",
      },
      {
        action: "Bypass",
        enabled: true,
        detail: "3 pulses",
        requirement: "Tool held",
        warning: "Noise may draw guards.",
      },
    ],
  };
  f.ui.draw = () =>
    drawLockPanel(f.ui, { x: 10, y: 10, w: 350, h: 238 }, panel, send);
  f.paint();
  expect(f.has("lock-desk-Use card")).toBe(false);
  expect(f.has("lock-desk-Sign in")).toBe(false);
  f.click("lock-tab-Access");
  expect(f.has("lock-desk-Use card")).toBe(false);
  f.click("lock-desk-Sign in");
  expect(send).toHaveBeenCalledWith("Sign in");
  f.click("lock-tab-Cards");
  f.wheel(85, 130, 999);
  expect(f.find("lock-desk-Issue card").rect.h).toBe(36);
  panel.actions = ["Pulse", "Stop"];
  panel.status = "Wait · 1 / 3";
  f.paint();
  expect(f.find("Pulse").rect.h).toBe(36);
  expect(f.has("lock-desk-Sign in")).toBe(false);
  panel.status = "NOW · 1 / 3";
  f.paint();
  f.click("Pulse");
  expect(send).toHaveBeenLastCalledWith("Pulse");
});

test("switching targets resets the console and a pending command cannot be repeated", () => {
  const f = kitFixture(520, 700),
    send = vi.fn();
  const panel = {
    target: "a",
    label: "Vault",
    grade: 5,
    status: "Card + bypass",
    actions: ["Use card", "Automatic", "Copy card"],
  };
  let pending = false;
  f.ui.draw = () =>
    drawLockPanel(f.ui, { x: 0, y: 0, w: 504, h: 550 }, panel, send, {
      pending,
    });
  f.paint();
  f.click("lock-tab-Bypass");
  f.click("lock-a-Automatic");
  expect(send).toHaveBeenCalledWith("Automatic");
  pending = true;
  f.paint();
  f.click("lock-a-Automatic");
  expect(send).toHaveBeenCalledTimes(1);
  panel.target = "b";
  pending = false;
  f.paint();
  expect(f.has("lock-a-Automatic")).toBe(false);
  f.click("lock-b-Use card");
  expect(send).toHaveBeenLastCalledWith("Use card");
});
test("the instrument draws the current server signal without a local timer", () => {
  const f = kitFixture(500, 560);
  const panel = {
    target: "door",
    label: "Door",
    grade: 3,
    status: "Wait · 2 / 4",
    actions: ["Pulse", "Stop"],
  };
  const text = vi.fn<CanvasRenderingContext2D["fillText"]>();
  f.ui.ctx.fillText = text;
  f.ui.draw = () =>
    drawLockPanel(f.ui, { x: 0, y: 0, w: 490, h: 500 }, panel, vi.fn());
  f.paint();
  expect(text.mock.calls.map((c) => c[0])).toContain("WAIT");
  text.mockClear();
  panel.status = "NOW · 2 / 4";
  f.paint();
  expect(text.mock.calls.map((c) => c[0])).toContain("NOW");
  expect(text.mock.calls.map((c) => c[0])).not.toContain("WAIT");
});
