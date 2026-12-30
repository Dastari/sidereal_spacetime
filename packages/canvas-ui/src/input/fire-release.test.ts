import { expect, test } from "vitest";
import { createPlayerControls } from "./controls";

test("fire distinguishes a physical release from focus loss, text capture and lost touch", () => {
  const controls = createPlayerControls();
  controls.situation = () => "helm";
  const releases: boolean[] = [];
  controls.subscribe({
    press: ({ id, down, cancelled }) => {
      if (!down && (id === "fire" || id === "fire-key"))
        releases.push(!!cancelled);
    },
  });
  const key = controls.bindings.keys("fire-key")[0];
  controls.keyDown(key, false);
  controls.keyUp(key);
  controls.keyDown(key, false);
  controls.releaseForText();
  controls.keyDown(key, false);
  controls.blur();
  controls.touchDown("fire");
  controls.touchUp("fire");
  controls.touchDown("fire");
  controls.touchUp("fire", true);
  controls.touchDown("fire");
  controls.leaveTouch();
  expect(releases).toEqual([false, true, true, false, true, true]);
});
