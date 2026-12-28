import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { cabinLighting } from "./cabin-lighting";
import {
  buildShadersAhead,
  renderRootReady,
  waitForRenderRoot,
} from "./mesh-readiness";
const engines: NullEngine[] = [];
afterEach(() => {
  engines.splice(0).forEach((engine) => engine.dispose());
  vi.useRealTimers();
});
function fixture() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine);
  const root = new TransformNode("staged", scene);
  root.setEnabled(false);
  const visible = CreateBox("visible", {}, scene);
  visible.parent = root;
  return { scene, root, visible };
}
test("checks all intended shaders under a hidden root, excluding hidden source/flight cohorts", () => {
  const { scene, root, visible } = fixture();
  const pending = vi.spyOn(visible, "isReady").mockReturnValue(false);
  const hidden = new TransformNode("flight", scene);
  hidden.parent = root;
  hidden.setEnabled(false);
  const roof = CreateBox("roof", {}, scene);
  roof.parent = hidden;
  const roofReady = vi.spyOn(roof, "isReady").mockReturnValue(false);
  expect(renderRootReady(root)).toBe(false);
  expect(pending).toHaveBeenCalledWith(true);
  expect(roofReady).not.toHaveBeenCalled();
  expect(renderRootReady(root, true)).toBe(false);
  expect(roofReady).toHaveBeenCalledWith(true);
  pending.mockReturnValue(true);
  expect(renderRootReady(root)).toBe(true);
  expect(root.isEnabled()).toBe(false);
});
test("the suit warms under the exterior lights and keeps its cabin finish for the next draw", () => {
  const { scene, visible } = fixture();
  const sun = new DirectionalLight("sun", Vector3.Down(), scene);
  const cabin = cabinLighting(scene, [sun]);
  const suit = new PBRMaterial("suit", scene);
  suit.clearCoat.isEnabled = true;
  visible.material = suit;
  cabin.actors([visible]);
  cabin.update(true);
  const lights = () => visible.lightSources.map((light) => light.name);
  const check = vi.spyOn(visible, "isReady").mockImplementation(() => {
    expect(lights()).toEqual(["sun"]);
    expect(suit.clearCoat.isEnabled).toBe(true);
    expect(suit.checkReadyOnEveryCall).toBe(true);
    return false;
  });
  cabin.prepareOutside(visible);
  expect(check).toHaveBeenCalledWith(true);
  expect(suit.checkReadyOnEveryCall).toBe(false);
  expect(lights()).toEqual(["cabin-ceiling"]);
  expect(suit.clearCoat.isEnabled).toBe(false);
});
test("disposal immediately cancels the owned shader poll without another query", async () => {
  vi.useFakeTimers();
  const { root, visible } = fixture();
  const pending = vi.spyOn(visible, "isReady").mockReturnValue(false);
  const wait = waitForRenderRoot(root, () => true);
  root.dispose();
  expect(await wait).toBe(false);
  await vi.runAllTimersAsync();
  expect(pending).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
test("descriptor revocation cancels warming and a ready replacement can finish", async () => {
  vi.useFakeTimers();
  const { root, visible } = fixture();
  const pending = vi.spyOn(visible, "isReady").mockReturnValue(false);
  let current = true;
  const wait = waitForRenderRoot(root, () => current);
  current = false;
  await vi.advanceTimersByTimeAsync(16);
  expect(await wait).toBe(false);
  pending.mockReturnValue(true);
  expect(await waitForRenderRoot(root, () => true)).toBe(true);
  await vi.runAllTimersAsync();
  expect(vi.getTimerCount()).toBe(0);
});

test("independent staging roots share one compilation allowance per frame and cancel on revocation", async () => {
  const { scene, visible } = fixture();
  const engine = scene.getEngine();
  let frame = 0,
    live = true;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const frames: number[] = [];
  vi.spyOn(visible, "isReady").mockImplementation(() => {
    frames.push(frame);
    engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
    return true;
  });
  const next: Array<() => void> = [];
  const run = () =>
    buildShadersAhead(
      [visible, visible],
      () => new Promise((resolve) => next.push(resolve)),
      () => live,
    );
  const done = Promise.all([run(), run()]);
  for (; frame < 4; frame++) {
    if (frame === 3) live = false;
    next.splice(0).forEach((resume) => resume());
    await Promise.resolve();
  }
  await done;
  expect(frames).toEqual([0, 1, 2]);
});

test("a long render between two warmers does not spend their shader budget", async () => {
  const { visible } = fixture();
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  const ready = vi.spyOn(visible, "isReady").mockReturnValue(true);
  const next = vi.fn(async () => {});
  try {
    await buildShadersAhead([visible], next, () => true);
    now = 50;
    await buildShadersAhead([visible], next, () => true, true);
    expect(next).toHaveBeenCalledTimes(2);
    expect(ready).toHaveBeenLastCalledWith(true, true);
  } finally {
    clock.mockRestore();
  }
});
