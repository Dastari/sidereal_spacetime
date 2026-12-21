import { afterEach, expect, it, vi } from "vitest";
import {
  contextMenuLayout,
  createContextMenu,
  itemActionLayout,
} from "./item-actions";
import { CanvasUI } from "./toolkit";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps compact menu rows on screen at every corner", () => {
  for (const [width, height] of [
    [980, 720],
    [360, 640],
    [568, 320],
    [320, 260],
  ]) {
    for (const x of [0, width - 32])
      for (const y of [0, height - 32]) {
        const { rect, pitch } = itemActionLayout(
          width,
          height,
          { x, y, w: 32, h: 32 },
          5,
        );
        expect(rect.x).toBeGreaterThanOrEqual(8);
        expect(rect.y).toBeGreaterThanOrEqual(8);
        expect(rect.x + rect.w).toBeLessThanOrEqual(width - 8);
        expect(rect.y + rect.h).toBeLessThanOrEqual(height - 8);
        expect(rect.h).toBe(8 + pitch * 5);
        expect(pitch).toBeGreaterThanOrEqual(27);
      }
  }
});

it("clamps offscreen anchors, flips wide triggers vertically, and sizes touch rows inside bounds", () => {
  const bounds = { x: 24, y: 40, w: 342, h: 520 };
  const wide = contextMenuLayout({
    width: 390,
    height: 600,
    bounds,
    anchor: { x: 36, y: 120, w: 300, h: 44 },
    count: 4,
    touch: true,
    title: "Small smelter",
    subtitle: "3 queued",
    dividers: 1,
    placement: "auto",
  });
  expect(wide.placed).toBe("below");
  expect(wide.pitch).toBe(44);
  expect(wide.rect.x).toBeGreaterThanOrEqual(bounds.x + 8);
  expect(wide.rect.y).toBeGreaterThanOrEqual(120 + 44);
  expect(wide.rect.x + wide.rect.w).toBeLessThanOrEqual(
    bounds.x + bounds.w - 8,
  );
  expect(wide.rect.y + wide.rect.h).toBeLessThanOrEqual(
    bounds.y + bounds.h - 8,
  );

  // Off-screen anchors clamp strictly within bounds.
  const farRight = contextMenuLayout({
    width: 800,
    height: 600,
    anchor: { x: 1400, y: 900, w: 0, h: 0 },
    count: 3,
    placement: "auto",
  });
  expect(farRight.rect.x + farRight.rect.w).toBeLessThanOrEqual(792);
  expect(farRight.rect.y + farRight.rect.h).toBeLessThanOrEqual(592);
  expect(farRight.rect.x).toBeGreaterThanOrEqual(8);
  expect(farRight.rect.y).toBeGreaterThanOrEqual(8);
});

it("createContextMenu restores trigger focus, consumes outside clicks, and auto-dismisses when anchor vanishes", () => {
  const canvasHandlers = new Map<string, Function>();
  const windowHandlers = new Map<string, Function>();
  const noop = () => {};
  const ctx = new Proxy(
    {
      measureText: (value: string) => ({ width: value.length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
    },
    {
      get: (target, key) => Reflect.get(target, key) ?? noop,
      set: (target, key, value) => Reflect.set(target, key, value),
    },
  );
  vi.stubGlobal("window", {
    devicePixelRatio: 1,
    addEventListener: (name: string, fn: Function) =>
      windowHandlers.set(name, fn),
    removeEventListener() {},
  });
  vi.stubGlobal("document", {
    hidden: false,
    hasFocus: () => true,
    activeElement: null,
    fonts: { ready: Promise.resolve() },
    addEventListener() {},
    removeEventListener() {},
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});

  const canvas = {
    clientWidth: 640,
    clientHeight: 420,
    style: { cursor: "" },
    dataset: {},
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => true,
    releasePointerCapture() {},
    getContext: () => ctx,
    setAttribute() {},
    addEventListener: (name: string, fn: Function) =>
      canvasHandlers.set(name, fn),
    removeEventListener() {},
  } as unknown as HTMLCanvasElement;

  const ui = new CanvasUI(canvas);
  const menu = createContextMenu(ui);
  const bgClick = vi.fn();
  const runAction = vi.fn();
  let showAnchor = true;

  ui.draw = () => {
    ui.button("bg", "Background", { x: 16, y: 16, w: 120, h: 36 }, bgClick);
    if (showAnchor) {
      ui.button("anchor-btn", "Row", { x: 16, y: 72, w: 120, h: 36 }, () => {});
    }
    menu.draw();
  };

  const paint = () => {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  };
  paint();

  ui.focus = "anchor-btn";
  ui.keyboard = true;
  menu.open({
    anchor: { x: 16, y: 72, w: 120, h: 36 },
    anchorId: "anchor-btn",
    triggerId: "anchor-btn",
    title: "Row",
    entries: [
      { id: "opt-disabled", label: "Locked", disabled: true, action: vi.fn() },
      { id: "opt-run", label: "Run", checked: true, action: runAction },
    ],
  });
  paint();
  expect(menu.isOpen()).toBe(true);
  expect(ui.focus).toBe("opt-run");

  // Outside click dismisses without clicking through to background button and restores focus.
  canvasHandlers.get("pointerdown")?.({
    clientX: 30,
    clientY: 24,
    button: 0,
    shiftKey: false,
    pointerId: 1,
    pointerType: "mouse",
    preventDefault() {},
    stopImmediatePropagation() {},
  });
  expect(menu.isOpen()).toBe(false);
  expect(bgClick).not.toHaveBeenCalled();
  expect(ui.focus).toBe("anchor-btn");

  // Reopen and remove the anchor -> auto-dismisses on paint.
  menu.open({
    anchor: { x: 16, y: 72, w: 120, h: 36 },
    anchorId: "anchor-btn",
    entries: [{ id: "opt-run", label: "Run", action: runAction }],
  });
  paint();
  expect(menu.isOpen()).toBe(true);
  showAnchor = false;
  paint();
  expect(menu.isOpen()).toBe(false);

  ui.dispose();
});
