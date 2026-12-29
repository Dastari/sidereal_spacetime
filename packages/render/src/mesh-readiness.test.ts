import { afterEach, expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { cabinLighting } from "./cabin-lighting";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  buildShadersAhead,
  framePassed,
  notifyFramePassed,
  renderRootReady,
  restoreMeshEffect,
  waitForRenderRoot,
} from "./mesh-readiness";
import { shaderFrameBusy, shaderBudget } from "./shader-budget";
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
/** Each of them needs a shader that nobody built before. */
function newShaders(root: TransformNode, from: AbstractMesh, names: string[]) {
  const scene = root.getScene(),
    engine = scene.getEngine(),
    built = new Set<string>();
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const meshes = names.map((name) => {
    const mesh = from.clone(name, root)!;
    vi.spyOn(mesh, "isReady").mockImplementation(() => {
      if (!built.has(name))
        engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
      built.add(name);
      return true;
    });
    return mesh;
  });
  return { built, meshes, next: () => void frame++ };
}
test("in the middle of the game one shader is built in a picture, and it still comes to an end", () => {
  const { root, visible } = fixture();
  vi.spyOn(visible, "isReady").mockReturnValue(true);
  const { built, next } = newShaders(root, visible, ["paint", "lamps", "pane"]);
  // Installs the limit.
  expect(shaderFrameBusy(root.getScene())).toBe(false);
  for (const n of [1, 2, 3]) {
    next();
    expect(renderRootReady(root, false, true)).toBe(false);
    // Another one that asks in the same picture has to wait.
    expect(renderRootReady(root, false, true)).toBe(false);
    expect(built.size).toBe(n);
  }
  next();
  expect(renderRootReady(root, false, true)).toBe(true);
});
test("lists of several owners share one new shader in a picture", async () => {
  const { root, visible } = fixture();
  const { built, meshes, next } = newShaders(root, visible, ["a", "b", "c"]);
  const waiting: (() => void)[] = [];
  const list = (some: AbstractMesh[]) =>
    buildShadersAhead(
      some,
      () => new Promise((done) => waiting.push(done)),
      () => true,
    );
  const done = Promise.all([list(meshes.slice(0, 2)), list(meshes.slice(2))]);
  for (const n of [1, 2, 3]) {
    next();
    waiting.splice(0).forEach((resume) => resume());
    await new Promise((passed) => setTimeout(passed));
    expect(built.size).toBe(n);
  }
  await done;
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

test("a waiting exit gets the next turn before combat and background work", () => {
  const { scene } = fixture(),
    engine = scene.getEngine();
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  const budget = shaderBudget(scene);
  expect(budget.due("background")).toBe(false);
  engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
  expect(budget.due("combat")).toBe(true);
  expect(budget.due()).toBe(true);
  frame++;
  expect(budget.due("background")).toBe(true);
  expect(budget.due("combat")).toBe(true);
  expect(budget.due()).toBe(false);
  engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
  frame++;
  expect(budget.due("background")).toBe(true);
  expect(budget.due("combat")).toBe(false);
  frame++;
  expect(budget.due("background")).toBe(false);
});

test("the outside waits for quiet, then gets a turn before spare effects", () => {
  const { scene } = fixture();
  const engine = scene.getEngine();
  const budget = shaderBudget(scene);
  let frame = 0;
  vi.spyOn(scene, "getFrameId").mockImplementation(() => frame);
  budget.hold(true, false);
  expect(budget.due("outside")).toBe(true);
  expect(budget.due("next")).toBe(false);
  budget.hold(false, false);
  engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
  expect(budget.due("outside")).toBe(true);
  frame++;
  expect(budget.due("background")).toBe(true);
  expect(budget.due("outside")).toBe(false);
});

test("an idle drive asks for the thin vapour variant without leaving any copies drawn", async () => {
  const { visible } = fixture();
  const observed: boolean[] = [];
  const check = vi.spyOn(visible, "isReady").mockImplementation(() => {
    observed.push(visible.hasThinInstances);
    return true;
  });
  expect(visible.hasThinInstances).toBe(false);
  await buildShadersAhead(
    [visible],
    async () => {},
    () => true,
    "thin",
  );
  expect(check).toHaveBeenCalledExactlyOnceWith(true, true);
  expect(observed).toEqual([true]);
  expect(visible.hasThinInstances).toBe(false);
  expect(visible.isEnabled()).toBe(false);
});

test("what is only for later waits after a change of view, and goes on at once when the airlock needs it", async () => {
  const { scene, root, visible } = fixture(),
    { built, meshes, next } = newShaders(root, visible, ["hull", "crane"]);
  let rank: "background" | "next" = "background",
    pictures = 0;
  shaderBudget(scene).hold(true, false);
  await buildShadersAhead(
    meshes,
    async () => {
      next();
      if (++pictures === 40) {
        expect(built.size).toBe(0);
        rank = "next";
      }
    },
    () => true,
    false,
    false,
    () => rank,
  );
  expect(built.size).toBe(2);
  // One in a picture, also then.
  expect(pictures).toBe(41);
});

test("framePassed reuses one persistent after-render observer across frames and cleans up on dispose", async () => {
  const { scene } = fixture();
  const addSpy = vi.spyOn(scene.onAfterRenderObservable, "add");
  const addOnceSpy = vi.spyOn(scene.onAfterRenderObservable, "addOnce");
  const removeSpy = vi.spyOn(scene.onAfterRenderObservable, "remove");

  const resolved: string[] = [];
  const p1 = framePassed(scene).then(() => resolved.push("a1"));
  const p2 = framePassed(scene).then(() => resolved.push("a2"));
  scene.onAfterRenderObservable.notifyObservers(scene);
  await Promise.all([p1, p2]);

  const p3 = framePassed(scene).then(() => resolved.push("b1"));
  scene.onAfterRenderObservable.notifyObservers(scene);
  await p3;

  expect(resolved).toEqual(["a1", "a2", "b1"]);
  expect(addSpy).toHaveBeenCalledTimes(1);
  expect(addOnceSpy).not.toHaveBeenCalled();

  scene.dispose();
  expect(removeSpy).toHaveBeenCalledTimes(1);
});

test("notifyFramePassed resolves framePassed waiters without firing onAfterRenderObservable or advancing _frameId", async () => {
  const { scene } = fixture();
  const afterRenderOnce = vi.fn();
  scene.onAfterRenderObservable.addOnce(afterRenderOnce);
  const frameBefore = scene.getFrameId();

  let resolved = false;
  const waiter = framePassed(scene).then(() => {
    resolved = true;
  });
  notifyFramePassed(scene);
  await waiter;

  expect(resolved).toBe(true);
  expect(afterRenderOnce).not.toHaveBeenCalled();
  expect(scene.getFrameId()).toBe(frameBefore);

  // One-shot onAfterRender subscriber still fires once on the real render.
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(afterRenderOnce).toHaveBeenCalledTimes(1);
});

test("shaderBudget advances across held cover ticks via notifyFramePassed while frameId stays 0", () => {
  const { scene } = fixture();
  const budget = shaderBudget(scene);
  expect(scene.getFrameId()).toBe(0);
  expect(budget.due("next")).toBe(false);

  // Triggering a shader compile locks the current tick.
  scene
    .getEngine()
    .onBeforeShaderCompilationObservable.notifyObservers({} as never);
  expect(budget.built()).toBe(true);
  expect(budget.due("next")).toBe(true);

  // A held WebGPU cover tick advances the budget epoch without advancing _frameId.
  notifyFramePassed(scene);
  expect(scene.getFrameId()).toBe(0);
  expect(budget.built()).toBe(false);
  expect(budget.due("next")).toBe(false);
});

test("restoreMeshEffect rebinds the cabin PBR effect on the same render id after prepareOutside (ready and async-not-ready)", async () => {
  const { scene } = fixture();
  const sun = new DirectionalLight("sun", new Vector3(0, -1, 0), scene);
  const deckLight = cabinLighting(scene, [sun]);
  const mesh = CreateBox("crew-torso", {}, scene);
  const mat = new PBRMaterial("crew-suit", scene);
  expect(mat.checkReadyOnEveryCall).toBe(false);
  mesh.material = mat;
  deckLight.actors([mesh]);
  deckLight.update(true);

  await vi.waitFor(() => {
    scene.incrementRenderId();
    expect(mesh.isReady(true)).toBe(true);
  });
  const cabinEffect = mesh.subMeshes[0]!.effect;
  expect(cabinEffect).toBeTruthy();

  // Case 1: outside effect is ready immediately. prepareOutside leaves subMesh.effect on
  // the outside effect with defines._renderId === scene.getRenderId(); plain mesh.isReady(true)
  // short-circuits via PushMaterial without restoring cabinEffect.
  expect(deckLight.prepareOutside(mesh)).toBe(true);
  const outsideEffect = mesh.subMeshes[0]!.effect;
  expect(outsideEffect).toBeTruthy();
  expect(outsideEffect).not.toBe(cabinEffect);
  expect(mesh.isReady(true)).toBe(true);
  expect(mesh.subMeshes[0]!.effect).toBe(outsideEffect);

  // restoreMeshEffect forces re-evaluation on the same renderId and restores checkReadyOnEveryCall.
  expect(restoreMeshEffect(mesh)).toBe(true);
  expect(mesh.subMeshes[0]!.effect).toBe(cabinEffect);
  expect(mat.checkReadyOnEveryCall).toBe(false);

  // Case 2: outside effect is not ready yet (async shader compilation in flight).
  // Even with hot-swapping disabled so prepareOutside attaches the unready outside effect,
  // restoreMeshEffect still restores the ready cabin effect on the same renderId.
  mat.allowShaderHotSwapping = false;
  const readySpy = vi.spyOn(outsideEffect!, "isReady").mockReturnValue(false);
  try {
    expect(deckLight.prepareOutside(mesh)).toBe(true);
    expect(mesh.subMeshes[0]!.effect).toBe(outsideEffect);
    expect(outsideEffect!.isReady()).toBe(false);
    expect(restoreMeshEffect(mesh)).toBe(true);
    expect(mesh.subMeshes[0]!.effect).toBe(cabinEffect);
    expect(mat.checkReadyOnEveryCall).toBe(false);
  } finally {
    readySpy.mockRestore();
  }
});
