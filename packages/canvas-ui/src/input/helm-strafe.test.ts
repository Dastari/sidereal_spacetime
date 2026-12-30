import { expect, it } from "vitest";
import { createPlayerControls } from "./controls";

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
