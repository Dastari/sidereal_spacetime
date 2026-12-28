import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { shaderBudget } from "./shader-budget";
import { HOLD_MS, MOST_HELD_MS, REST_MS, createViewCalm } from "./view-calm";

it("holds preparations for later after a change of view, but not in a fight and not for ever", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => ++frame);
  const budget = shaderBudget(scene),
    calm = createViewCalm(scene),
    waits = () =>
      (["next", "combat", "background"] as const).filter((priority) =>
        budget.due(priority),
      );
  calm(0, ["inside"], false);
  expect(waits()).toEqual([]);
  calm(1000, ["outside"], false);
  expect(waits()).toEqual(["combat", "background"]);
  calm(2000, ["outside"], true);
  expect(waits()).toEqual(["background"]);
  calm(1000 + HOLD_MS, ["outside"], false);
  expect(waits()).toEqual([]);

  // A room still being built gets the next shader even when the initial
  // hold has expired. Combat can still go first.
  calm(10000, ["deck"], false, true);
  calm(10000 + HOLD_MS + 1, ["deck"], true, true);
  expect(waits()).toEqual(["background"]);
  calm(10000 + 2 * HOLD_MS + 1, ["deck"], false);
  expect(waits()).toEqual([]);

  // One door after another.
  let held = 0;
  const begin = 100_000,
    long = MOST_HELD_MS + REST_MS;
  for (let at = 0; at < long; at += 1000) {
    calm(begin + at, [at], false);
    if (waits().length) held++;
  }
  expect(held).toBe(MOST_HELD_MS / 1000);
  engine.dispose();
});

it("lets the shaders of a fight go before everything else", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const budget = shaderBudget(scene);
  budget.hold(true, true);
  // Somebody else built one in this picture; both want the next.
  engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
  expect([budget.due("next"), budget.due("combat")]).toEqual([true, true]);
  frame++;
  expect([budget.due("next"), budget.due("combat")]).toEqual([true, false]);
  engine.dispose();
});
