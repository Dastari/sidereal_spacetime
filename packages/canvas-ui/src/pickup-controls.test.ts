import { afterEach, expect, it, vi } from "vitest";
import { kitFixture, touchScreen } from "./kit/test-fixture";
import { createPickupControls } from "./pickup-controls";
import { createPlayerControls } from "./input/controls";
import type { GameUIActions } from "./index";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function setup(touch = false) {
  if (touch) touchScreen();
  const f = kitFixture(960, 640);
  const listeners = vi.spyOn(window, "addEventListener");
  const controls = createPlayerControls();
  const pickups = {
    enabled: vi.fn(() => true),
    points: vi.fn(() => [
      { id: "salvage:ore", x: 150, y: 250 },
      { id: "asteroid:rock~1.2", x: 170, y: 260 },
    ]),
    selected: new Set<string>(),
    message: "",
    running: false,
    select: vi.fn(),
    order: vi.fn(),
    cancel: vi.fn(),
  };
  const actions = { pickups, attackBox: vi.fn(), droneBox: vi.fn() };
  const overlay = createPickupControls(
    f.ui,
    controls,
    () => actions as unknown as GameUIActions,
    () => true,
  );
  f.ui.draw = overlay.draw;
  f.paint();
  function event(type: string, x: number, y: number, extra: object = {}) {
    const cb = listeners.mock.calls.find(
      ([k]) => k === type,
    )?.[1] as EventListener;
    const stopImmediatePropagation = vi.fn();
    cb({
      type,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: 1,
      isPrimary: true,
      pointerId: 1,
      pointerType: touch ? "touch" : "mouse",
      target: f.ui.canvas,
      preventDefault: vi.fn(),
      stopImmediatePropagation,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      metaKey: false,
      ...extra,
    } as unknown as Event);
    return stopImmediatePropagation;
  }
  return { f, overlay, event, pickups, actions, controls };
}
it("keeps Shift out of thrust until a fresh press after either drag ending", () => {
  const { controls, event } = setup();
  controls.situation = () => "helm";
  for (const code of ["ShiftLeft", "ShiftRight"]) {
    for (const end of ["pointerup", "pointercancel"]) {
      controls.keyDown(code, false);
      expect(controls.isHeld("afterburner")).toBe(true);
      event("pointerdown", 220, 320, { shiftKey: true });
      event("pointermove", 100, 200, { shiftKey: true });
      controls.keyDown(code, true);
      expect(controls.isHeld("afterburner")).toBe(false);
      event(end, 100, 200, { shiftKey: true });
      controls.keyDown(code, true);
      expect(controls.isHeld("afterburner")).toBe(false);
      controls.keyUp(code);
    }
  }
});
it("captures one world pointer for the original modifier and dispatches only on release", () => {
  const { event, actions, pickups } = setup();
  for (const key of ["shiftKey", "ctrlKey", "altKey"]) {
    expect(
      event("pointerdown", 220, 320, { [key]: true }),
    ).toHaveBeenCalledOnce();
    event("pointermove", 100, 200);
    expect(
      event("pointerup", 100, 200, { pointerId: 2 }),
    ).not.toHaveBeenCalled();
    event("pointerup", 100, 200);
  }
  expect(actions.attackBox).toHaveBeenCalledExactlyOnceWith({
    x: 100,
    y: 200,
    w: 120,
    h: 120,
  });
  expect(actions.droneBox).toHaveBeenCalledOnce();
  expect(pickups.order.mock.calls.map((c) => c[0])).toEqual([
    "tractor",
    "drone",
  ]);
});
it("leaves ordinary, secondary, mixed and UI gestures alone and cancels on loss", () => {
  const { f, event, pickups } = setup();
  for (const options of [
    {},
    { shiftKey: true, button: 2 },
    { ctrlKey: true, shiftKey: true },
    { altKey: true, isPrimary: false },
  ]) {
    expect(event("pointerdown", 100, 200, options)).not.toHaveBeenCalled();
  }
  pickups.running = true;
  f.paint();
  const r = f.find("box-cancel").rect;
  expect(
    event("pointerdown", r.x + 3, r.y + 3, { shiftKey: true }),
  ).not.toHaveBeenCalled();
  pickups.running = false;
  f.paint();
  event("pointerdown", 100, 200, { shiftKey: true });
  event("pointercancel", 220, 320);
  event("pointerdown", 100, 200, { shiftKey: true });
  pickups.enabled.mockReturnValue(false);
  event("pointerup", 220, 320);
  expect(pickups.order).not.toHaveBeenCalled();
});
it("arms a one-drag touch preview without ordering a rock or a pile", () => {
  const { f, event, pickups } = setup(true);
  f.click("pickup-box");
  f.click("box-select");
  event("pointerdown", 100, 200);
  event("pointermove", 220, 320);
  f.paint();
  expect(f.has("box-cancel")).toBe(false);
  event("pointerup", 220, 320);
  expect(pickups.select).toHaveBeenCalledExactlyOnceWith([
    "salvage:ore",
    "asteroid:rock~1.2",
  ]);
  expect(event("pointerdown", 100, 200)).not.toHaveBeenCalled();
  expect(pickups.order).not.toHaveBeenCalled();
});

it("frees the old desktop prompt for box drags without hiding queue actions", () => {
  const { f, event, pickups } = setup();
  expect(f.ui.hits).toHaveLength(0);
  expect(f.ui.panels).toHaveLength(0);
  expect(
    event("pointerdown", 332, 64, { shiftKey: true }),
  ).toHaveBeenCalledOnce();
  event("pointerup", 100, 300);
  expect(pickups.order).toHaveBeenCalledOnce();
  pickups.running = true;
  f.paint();
  expect(f.has("pickup-box")).toBe(false);
  expect(f.find("box-cancel").label).toBe("Stop queue");
  f.click("box-cancel");
  expect(pickups.cancel).toHaveBeenCalledOnce();
  pickups.running = false;
  pickups.message = "Queue stopped";
  f.paint();
  expect(f.find("box-cancel").label).toBe("Dismiss");
  pickups.message = "";
  pickups.selected.add("salvage:ore");
  f.paint();
  expect(f.has("pickup-tractor")).toBe(true);
  expect(f.has("pickup-drone")).toBe(true);
});

it("shows the chooser for a controller and removes it again for the mouse", () => {
  const { f, controls } = setup();
  controls.use("gamepad");
  f.paint();
  expect(f.has("pickup-box")).toBe(true);
  controls.use("keyboard");
  f.paint();
  expect(f.has("pickup-box")).toBe(false);
});
