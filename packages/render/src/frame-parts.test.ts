import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { measureComputer, watchFrameParts } from "./frame-parts";

test("a recording names every listener and step of a frame, and then leaves the scene as it was", () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  let clock = 0;
  const slow = vi.fn(() => {
      clock += 3;
    }),
    leaving = vi.fn();
  const observer = scene.onBeforeRenderObservable.add(function lanterns() {
    slow();
  });
  const { callback } = observer!;
  scene.onAfterRenderObservable.add(leaving);
  const watch = watchFrameParts(scene, () => clock);
  scene.render();
  watch.frame();
  // Taken away by its function while the recording runs.
  expect(scene.onAfterRenderObservable.removeCallback(leaving)).toBe(true);
  scene.render();
  watch.frame();
  const parts = watch.stop(),
    named = parts.find(({ part }) => /^before: .*slow/.test(part))!;
  expect(named).toMatchObject({ ms: 3, maxMs: 3, calls: 1 });
  // The scene does not count what its listeners did.
  expect(parts.filter(({ ms }) => ms > 0)).toEqual([named]);
  expect(observer!.callback).toBe(callback);
  expect(Object.hasOwn(scene, "render")).toBe(false);
  expect(Object.hasOwn(scene, "_evaluateActiveMeshes")).toBe(false);
  slow.mockClear();
  scene.render();
  expect(slow).toHaveBeenCalledOnce();
  engine.dispose();
});

test("the fixed sum gives a time", () => {
  const { bestMs, middleMs } = measureComputer();
  expect(bestMs).toBeGreaterThan(0);
  expect(middleMs).toBeGreaterThanOrEqual(bestMs);
});
