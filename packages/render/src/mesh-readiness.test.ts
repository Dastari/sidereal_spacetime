import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { cabinLighting } from "./cabin-lighting";
import { renderRootReady, waitForRenderRoot } from "./mesh-readiness";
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
test("in the middle of the game shaders are built in several pictures, and it still comes to an end", () => {
  const { root, visible } = fixture();
  const built = new Set<string>();
  const slow = (name: string) => {
    const mesh = visible.clone(name, root)!;
    vi.spyOn(mesh, "isReady").mockImplementation(() => {
      if (!built.has(name)) {
        const until = performance.now() + 6;
        while (performance.now() < until);
        built.add(name);
      }
      return true;
    });
  };
  for (const name of ["paint", "lights", "glass"]) slow(name);
  vi.spyOn(visible, "isReady").mockReturnValue(true);
  for (const n of [1, 2, 3]) {
    expect(renderRootReady(root, false, 4)).toBe(false);
    expect(built.size).toBe(n);
  }
  expect(renderRootReady(root, false, 4)).toBe(true);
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
  expect(cabin.prepareOutside(visible)).toBe(true);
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
