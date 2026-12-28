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

  // Only what the fight needs, for as long as it lasts.
  calm(50_000, ["outside"], true);
  expect(waits()).toEqual(["background"]);
  calm(50_016, ["outside"], false);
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

it("keeps later work waiting while a room takes more than one hold to arrive", () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const budget = shaderBudget(scene);
  const calm = createViewCalm(scene);
  calm(0, ["deck"], false);
  calm(1, ["deck"], false, true);
  calm(HOLD_MS + 2, ["deck"], false, true);
  expect(budget.due("background")).toBe(true);
  expect(budget.due("next")).toBe(false);
  calm(2 * HOLD_MS + 2, ["deck"], false);
  expect(budget.due("background")).toBe(false);
  engine.dispose();
});
