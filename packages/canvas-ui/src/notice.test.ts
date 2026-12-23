import { afterEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { mountNotice } from "./notice";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(width: number, height: number) {
  const f = kitFixture(480, 80),
    game = { isConnected: true, focus: vi.fn() };
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  let frame = () => {},
    clock = 0;
  const size = (name: string) =>
    Number(new RegExp(`;${name}:(\\d+)px`).exec(canvas.style.cssText)![1]);
  const canvas = Object.assign(f.ui.canvas, {
    addEventListener: (name: string, fn: (e: unknown) => void) =>
      listeners.set(name, [...(listeners.get(name) ?? []), fn]),
    remove: vi.fn(),
  });
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size("width") },
    clientHeight: { get: () => size("height") },
  });
  Object.assign(document, {
    createElement: () => canvas,
    body: { appendChild: vi.fn() },
  });
  vi.stubGlobal("innerWidth", width);
  vi.stubGlobal("innerHeight", height);
  vi.stubGlobal("requestAnimationFrame", (next: () => void) => {
    frame = next;
    return 1;
  });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const reload = vi.fn(),
    dismiss = vi.fn();
  const notice = mountNotice({
    title: "New version ready",
    text: "Reload to play it. You stay where you are.",
    actions: [{ id: "reload", label: "Reload", action: reload }],
    dismiss,
  });
  const paint = () => {
    for (let i = 0; i < 4; i++) {
      clock += 40;
      frame();
    }
  };
  paint();
  const press = (x: number, y: number) => {
    for (const type of ["pointermove", "pointerdown", "pointerup"])
      for (const fn of listeners.get(type) ?? [])
        fn({
          clientX: x,
          clientY: y,
          button: 0,
          pointerId: 1,
          pointerType: "mouse",
          target: canvas,
          preventDefault: () => {},
          stopImmediatePropagation: () => {},
        });
    paint();
  };
  return { notice, canvas, size, press, reload, dismiss, listeners, game };
}

it.each([
  [1920, 1080],
  [844, 390],
  [390, 844],
])("fits on the page at %i x %i and answers a press", (width, height) => {
  const f = mount(width, height);
  expect(f.size("width")).toBeLessThanOrEqual(width - 12);
  expect(f.size("height")).toBeLessThan(140);
  // Along the lowest line of the message only the button and the cross answer.
  for (let x = 4; x < f.size("width"); x += 8) f.press(x, f.size("height") / 2);
  for (let x = 4; x < f.size("width"); x += 8)
    f.press(x, f.size("height") - 24);
  for (let x = 4; x < f.size("width"); x += 8) f.press(x, 24);
  expect(f.reload).toHaveBeenCalled();
  expect(f.dismiss).toHaveBeenCalled();
});

it("gives the keyboard back to the game", () => {
  const f = mount(1280, 720);
  for (const fn of f.listeners.get("focus")!) fn({ relatedTarget: f.game });
  f.notice.dispose();
  f.notice.dispose();
  expect(f.canvas.remove).toHaveBeenCalledOnce();
  expect(f.game.focus).toHaveBeenCalledOnce();
});
