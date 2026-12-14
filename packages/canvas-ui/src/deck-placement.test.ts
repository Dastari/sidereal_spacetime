import { afterEach, expect, it, vi } from "vitest";
import { deckPlacementLayout } from "./deck-placement";
import {
  createDeckPlacementToolbar,
  type DeckPlacementToolbarState,
} from "./service-window";
import { CanvasUI } from "./toolkit";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  const events = new Map<string, Function>();
  const listeners = {
    addEventListener: (type: string, fn: Function) => events.set(type, fn),
    removeEventListener() {},
  };
  const ctx = new Proxy(
    {
      measureText: (s: string) => ({ width: s.length * 7 }),
      createLinearGradient: () => ({ addColorStop() {} }),
    },
    { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) },
  );
  vi.stubGlobal("window", {
    ...listeners,
    addEventListener(type: string, fn: Function) {
      if (type === "keydown") events.set(type, fn);
    },
    devicePixelRatio: 1,
  });
  vi.stubGlobal("document", {
    ...listeners,
    fonts: { ready: Promise.resolve() },
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  vi.stubGlobal("navigator", {
    getGamepads: () => [
      { buttons, axes: [], connected: true, mapping: "standard" },
    ],
  });
  vi.stubGlobal(
    "KeyboardEvent",
    class {
      constructor(_type: string, fields: object) {
        Object.assign(this, fields);
      }
      stopImmediatePropagation() {}
      preventDefault() {}
    },
  );
  const ui = new CanvasUI({
    ...listeners,
    clientWidth: 390,
    clientHeight: 570,
    getContext: () => ctx,
    setAttribute() {},
    closest: () => null,
    style: {},
    focus() {},
    setPointerCapture() {},
    hasPointerCapture: () => false,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  } as unknown as HTMLCanvasElement);
  const state: DeckPlacementToolbarState = {
    title: "Medium cargo crate",
    x: -3,
    y: 4,
    width: 2,
    height: 1,
    quarterTurns: 0,
    pending: false,
    rotate: vi.fn(),
    confirm: vi.fn(),
    cancel: vi.fn(),
  };
  const close = vi.fn();
  const service = createDeckPlacementToolbar(() => ({ ...state }), close);
  ui.draw = () => service.draw(ui);
  ui.escape = () => service.close!();
  function paint() {
    ui.fluid = true;
    ui.invalidate();
    ui.paint();
  }
  paint();
  function pointer(type: string, x: number, y: number) {
    const stop = vi.fn();
    events.get(type)!({
      clientX: x,
      clientY: y,
      pointerId: 1,
      button: 0,
      stopImmediatePropagation: stop,
      preventDefault() {},
    });
    return stop.mock.calls.length > 0;
  }
  const key = (code: string) => {
    const stop = vi.fn();
    events.get("keydown")!({
      key: code,
      code,
      stopImmediatePropagation: stop,
      preventDefault() {},
    });
    return stop.mock.calls.length > 0;
  };
  function pad(index: number) {
    buttons[index].pressed = true;
    paint();
    buttons[index].pressed = false;
    paint();
  }
  const hit = (id: string) => ui.hits.find((h) => h.id === "deck-" + id)!;
  return { ui, paint, state, close, pointer, key, pad, hit };
}

it("keeps all three controls inside the panel across desktop, phone and zoomed layouts", () => {
  for (const [w, h] of [
    [320, 540],
    [390, 720],
    [632, 320],
    [1440, 900],
    [230, 205],
    [768, 1024],
  ]) {
    const { panel, cancel, rotate, confirm } = deckPlacementLayout({
      x: 0,
      y: 0,
      w,
      h,
    });
    expect(panel.y).toBeGreaterThan(h / 2);
    expect(panel.y + panel.h).toBeLessThanOrEqual(h);
    expect(panel.x + panel.w).toBeLessThanOrEqual(w);
    for (const r of [cancel, rotate, confirm]) {
      expect(r.x).toBeGreaterThanOrEqual(panel.x);
      expect(r.y).toBeGreaterThanOrEqual(panel.y);
      expect(r.x + r.w).toBeLessThanOrEqual(panel.x + panel.w);
      expect(r.y + r.h).toBeLessThanOrEqual(panel.y + panel.h);
      expect(r.h).toBeGreaterThanOrEqual(32);
    }
    expect(cancel.x + cancel.w).toBeLessThan(rotate.x);
    expect(rotate.x + rotate.w).toBeLessThan(confirm.x);
  }
});

it("lets the world receive deck clicks and zoom, absorbs toolbar input and restores normal modality", () => {
  const { ui, pointer, hit, state, paint } = setup();
  expect(ui.blocked()).toBe(true);
  expect(pointer("pointerdown", 100, 100)).toBe(false);
  expect(pointer("wheel", 100, 100)).toBe(false);
  expect(ui.pointerBlocked()).toBe(false);
  const panel = ui.panels[0];
  expect(pointer("pointerdown", panel.x + 12, panel.y + 20)).toBe(true);
  expect(pointer("wheel", panel.x + 12, panel.y + 20)).toBe(true);
  const { x, y } = hit("rotate").rect;
  expect(pointer("pointerdown", x + 12, y + 12)).toBe(true);
  expect(pointer("pointermove", 100, 100)).toBe(true);
  expect(ui.pointerBlocked()).toBe(true);
  pointer("pointerup", 100, 100);
  expect(state.rotate).not.toHaveBeenCalled();
  expect(ui.pointerBlocked()).toBe(false);
  ui.draw = () => {
    ui.modal = true;
  };
  paint();
  expect(pointer("pointerdown", 100, 100)).toBe(true);
  ui.dispose();
});

it("routes keyboard and standard controller focus through the same button actions", () => {
  const { ui, key, state, pad, close } = setup();
  key("F6");
  expect(ui.focus).toBe("deck-cancel");
  key("Tab");
  key("Enter");
  expect(state.rotate).toHaveBeenCalledOnce();
  pad(15);
  expect(ui.focus).toBe("deck-confirm");
  pad(0);
  expect(state.confirm).toHaveBeenCalledOnce();
  pad(1);
  expect(close).toHaveBeenCalledOnce();
  ui.dispose();
});

it("passes only WASD and R to the active placement editor and consumes all keys while pending", () => {
  const { ui, key, paint, state } = setup();
  for (const code of ["KeyW", "KeyA", "KeyS", "KeyD", "KeyR"])
    expect(key(code)).toBe(false);
  for (const code of ["KeyE", "KeyI", "Space", "ShiftLeft", "KeyN", "KeyZ"])
    expect(key(code)).toBe(true);
  expect(ui.blocked()).toBe(true);
  state.pending = true;
  paint();
  expect(key("KeyR")).toBe(true);
  expect(key("KeyW")).toBe(true);
  state.pending = false;
  paint();
  ui.draw = () => {
    ui.modal = true;
  };
  paint();
  expect(key("KeyR")).toBe(true);
  ui.dispose();
});

it("checks live geometry and errors between paint and action and blocks pending dismissal", () => {
  const { state, ui, hit, close, paint, key } = setup();
  const apply = hit("confirm").action!;
  state.x++;
  apply();
  state.x--;
  state.problem = "Cell occupied";
  apply();
  expect(state.confirm).not.toHaveBeenCalled();
  paint();
  expect(hit("confirm").disabled).toBe(true);
  expect(hit("rotate").label).toContain("Cell occupied");
  hit("rotate").action!();
  expect(state.rotate).toHaveBeenCalledOnce();
  const cancel = hit("cancel").action!;
  cancel();
  expect(state.cancel).toHaveBeenCalledOnce();
  state.problem = undefined;
  state.pending = true;
  apply();
  cancel();
  key("Escape");
  expect(state.confirm).not.toHaveBeenCalled();
  expect(state.cancel).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  paint();
  expect(ui.hits.every((h) => h.disabled)).toBe(true);
  ui.dispose();
});

it("announces the support level and refuses a stale stack height", () => {
  const { state, ui, paint, hit } = setup();
  state.baseZM = 0.5;
  paint();
  expect(hit("confirm").label).toContain("↑ 0.5 m");
  const apply = hit("confirm").action!;
  state.baseZM = 1;
  apply();
  expect(state.confirm).not.toHaveBeenCalled();
  paint();
  hit("confirm").action!();
  expect(state.confirm).toHaveBeenCalledOnce();
  ui.dispose();
});
