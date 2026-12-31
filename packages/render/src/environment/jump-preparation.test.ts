import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { shaderBudget } from "../shader-budget";
import { createJumpPreparation } from "./jump-preparation";

let scene: Scene;
beforeEach(() => {
  scene = new Scene(new NullEngine());
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => ++frame);
});
afterEach(() => {
  scene.getEngine().dispose();
});

it("starts the sky first and continues it even when the wave pipeline never settles", () => {
  const calls: string[] = [];
  const sky = () => {
    calls.push("sky");
    return calls.length === 3;
  };
  const prep = createJumpPreparation(scene, sky, () => {
    calls.push("wave");
    return false;
  });
  for (let i = 0; i < 5; i++) {
    prep.step(true, false);
  }
  expect(calls).toEqual(["sky", "wave", "sky", "wave", "wave"]);
  expect(prep.ready(false)).toBe(false);
  expect(prep.ready(true)).toBe(true);
});

it("respects held background work and only requests the wave when it can draw", () => {
  const sky = vi.fn(() => true),
    wave = vi.fn(() => true);
  const prep = createJumpPreparation(scene, sky, wave);
  shaderBudget(scene).hold(true, false);
  prep.step(false, true);
  expect(sky).not.toHaveBeenCalled();
  prep.step(true, true);
  expect(sky).toHaveBeenCalledOnce();
  expect(prep.ready(true)).toBe(true);
  expect(wave).not.toHaveBeenCalled();
  prep.step(true, false);
  expect(wave).toHaveBeenCalledOnce();
  prep.step(true, false);
  expect(prep.ready(false)).toBe(true);
  expect(wave).toHaveBeenCalledOnce();
});

it("prepares both again for another target", () => {
  let target = 1;
  const sky = vi.fn(() => true),
    wave = vi.fn(() => true),
    prep = createJumpPreparation(scene, sky, wave, () => target);
  for (let i = 0; i < 4; i++) prep.step(true, false);
  expect(prep.ready(false)).toBe(true);
  target++;
  expect(prep.ready(false)).toBe(false);
  for (let i = 0; i < 4; i++) prep.step(true, false);
  expect(prep.ready(false)).toBe(true);
  expect([sky, wave].map(({ mock }) => mock.calls.length)).toEqual([2, 2]);
});
