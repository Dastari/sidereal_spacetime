import { afterEach, expect, it, vi } from "vitest";
import {
  type ConnectionLostState,
  drawConnectionLost,
  mountConnectionLost,
  outageTime,
} from "./connection-lost";
import { kitFixture } from "./kit/test-fixture";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("counts in minutes and seconds", () => {
  expect([0, 5, 59, 60, 725].map(outageTime)).toEqual([
    "0:00",
    "0:05",
    "0:59",
    "1:00",
    "12:05",
  ]);
});

function draw(state: ConnectionLostState, width = 1280, height = 720) {
  const f = kitFixture(width, height),
    said: string[] = [],
    reload = vi.fn();
  let box = { x: 0, y: 0, w: 0, h: 0 };
  f.ui.ctx.fillText = (text) => void said.push(text);
  f.ui.draw = () => {
    said.length = 0;
    box = drawConnectionLost(
      f.ui,
      "lost",
      { x: 0, y: 0, w: width, h: height },
      state,
      reload,
    );
  };
  f.paint();
  return { f, reload, box, said: said.join(" ") };
}

it.each([
  [1920, 1080],
  [844, 390],
  [390, 844],
])("says it with the time on %i x %i", (width, height) => {
  const { said, box, f } = draw({ seconds: 5 }, width, height);
  expect(said).toContain("Connection lost");
  expect(said).toContain("Reconnecting… 0:05");
  expect(f.ui.hits).toHaveLength(0);
  const long = draw({ seconds: 83 }, width, height);
  expect(long.said).toContain("Reconnecting… 1:23");
  for (const r of [box, long.box]) {
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.x + r.w).toBeLessThanOrEqual(width);
    expect(r.y).toBeGreaterThanOrEqual(0);
    expect(r.y + r.h).toBeLessThanOrEqual(height);
  }
});

it.each([
  ["a long wait", { seconds: 60 }, "Connection lost"],
  ["a new version", { seconds: 5, update: true }, "The game was updated"],
  ["nothing that reconnects", { seconds: 5, stopped: true }, "by itself"],
])("offers to load the page again for %s", (_, state, words) => {
  const { f, reload, said } = draw(state);
  expect(said).toContain(words);
  f.click("lost-reload");
  expect(reload).toHaveBeenCalledOnce();
});

it("covers the page, takes the keyboard and gives it back", () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  const f = kitFixture(1280, 720),
    game = { isConnected: true, focus: vi.fn() };
  const canvas = Object.assign(f.ui.canvas, {
    remove: vi.fn(),
    focus: vi.fn(() => Object.assign(document, { activeElement: canvas })),
    setAttribute: vi.fn(),
  });
  Object.assign(document, {
    createElement: () => canvas,
    body: { appendChild: vi.fn() },
    activeElement: game,
  });
  vi.stubGlobal("innerWidth", 1280);
  vi.stubGlobal("innerHeight", 720);
  let frame = () => {},
    clock = 0;
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
    frame = next;
    return 1;
  });
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 40));
  const said: string[] = [];
  f.ui.ctx.fillText = (text) => void said.push(text);
  const state = { update: false };
  const cover = mountConnectionLost({ read: () => state, reload: vi.fn() });
  expect(canvas.style.cssText).toContain("inset:0");
  expect(document.activeElement).toBe(canvas);
  frame();
  frame();
  expect(said.join(" ")).toContain("Reconnecting… 0:00");
  vi.advanceTimersByTime(12_000);
  frame();
  frame();
  expect(said.join(" ")).toContain("Reconnecting… 0:12");
  state.update = true;
  vi.advanceTimersByTime(1_000);
  frame();
  frame();
  expect(said.join(" ")).toContain("The game was updated");
  expect(canvas.setAttribute).toHaveBeenLastCalledWith(
    "aria-label",
    expect.stringContaining("Load the page again"),
  );
  cover.dispose();
  cover.dispose();
  expect(canvas.remove).toHaveBeenCalledOnce();
  expect(game.focus).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
