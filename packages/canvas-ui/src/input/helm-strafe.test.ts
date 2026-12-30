import { expect, it, vi } from "vitest";
import { createPlayerControls, listenToKeyboard } from "./controls";

it("changes an already held helm turn on Alt edges and forgets both on blur", () => {
  const controls = createPlayerControls();
  controls.situation = () => "helm";
  const changes: boolean[] = [];
  controls.subscribe({
    steeringChanged: () => changes.push(controls.strafing),
  });
  controls.keyDown("KeyA", false);
  controls.keyDown("AltLeft", false);
  controls.keyDown("AltRight", false);
  controls.keyUp("AltLeft");
  expect(controls.strafing).toBe(true);
  controls.keyUp("AltRight");
  expect(changes).toEqual([true, false]);
  controls.keyUp("KeyA");
  controls.keyDown("AltLeft", false);
  controls.keyDown("KeyD", false);
  expect(controls.strafing).toBe(true);
  controls.keyUp("KeyD");
  expect(controls.strafing).toBe(false);
  controls.keyDown("KeyD", false);
  controls.blur();
  controls.keyDown("KeyD", true);
  expect(controls.strafing).toBe(false);
  expect(controls.isHeld("right")).toBe(false);
  controls.keyUp("KeyD");
  controls.keyDown("KeyD", false);
  expect(controls.strafing).toBe(false);
});

it("takes only remapped helm chords after a focused Alt press", () => {
  const controls = createPlayerControls();
  controls.situation = () => "helm";
  controls.bindings.set("keys", "left", "ArrowLeft");
  controls.bindings.set("keys", "right", "Digit9");
  const events = new EventTarget();
  vi.stubGlobal("window", events);
  const key = (code: string, type = "keydown") => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      code,
      altKey: true,
      repeat: false,
    });
    events.dispatchEvent(event);
    return event.defaultPrevented;
  };
  let editing = true;
  const close = listenToKeyboard(controls, () => editing);
  controls.subscribe({ press: () => true });
  try {
    key("AltLeft");
    editing = false;
    expect(key("ArrowLeft")).toBe(false);
    key("AltLeft");
    expect(key("KeyA")).toBe(false);
    expect(key("ArrowRight")).toBe(false);
    expect(key("ArrowLeft")).toBe(true);
    expect(controls.strafing).toBe(true);
    key("ArrowLeft", "keyup");
    expect(key("Digit9")).toBe(true);
    expect(controls.isHeld("right")).toBe(true);
    events.dispatchEvent(new Event("blur"));
    expect(key("Digit9")).toBe(false);
    expect(controls.strafing).toBe(false);
  } finally {
    close();
    vi.unstubAllGlobals();
  }
});
