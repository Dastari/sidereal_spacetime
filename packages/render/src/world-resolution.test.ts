import { GlowLayer } from "@babylonjs/core/Layers/glowLayer";
import { setGlowLayerEnabled } from "./glow-switch";
import { createDebugFeatures } from "./debug-features";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { PassPostProcess } from "@babylonjs/core/PostProcesses/passPostProcess";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import {
  createAntialiasing,
  prepareWorldAntialiasing,
} from "./antialiasing-pipeline";
import { screenPixels } from "./screen-pixels";
import { createWorldResolution } from "./world-resolution";

const engines: NullEngine[] = [];
afterEach(() => engines.splice(0).forEach((engine) => engine.dispose()));

/** A page of 1000 by 600 on an engine without a card. */
function page() {
  const engine = new NullEngine({
    renderWidth: 1000,
    renderHeight: 600,
    textureSize: 512,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  });
  engines.push(engine);
  let size = { width: 1000, height: 600 },
    level = 1;
  engine.getRenderWidth = () => size.width;
  engine.getRenderHeight = () => size.height;
  engine.getHardwareScalingLevel = () => level;
  engine.setSize = (width, height) => {
    size = { width, height };
    engine.onResizeObservable.notifyObservers(engine);
    return true;
  };
  engine.setHardwareScalingLevel = (next) => {
    level = next;
    engine.resize();
  };
  engine.resize = () => void engine.setSize(1000 / level, 600 / level);
  return engine;
}

it("gives the interface all pixels of the screen", () => {
  expect(screenPixels(1)).toBe(1);
  expect(screenPixels(1.5)).toBe(1.5);
  expect(screenPixels(3)).toBe(3);
  expect(screenPixels(4)).toBe(3);
  expect(screenPixels(0)).toBe(1);
  expect(screenPixels(undefined)).toBe(1);
});

it("keeps the canvas sharp and tells the smaller size of the world", () => {
  const engine = page(),
    own = createWorldResolution(engine);
  own.set(0.67, 2);
  // Nothing scales the picture yet: the world is drawn at the size of the screen.
  expect(engine.getRenderWidth()).toBe(2000);
  own.live = true;
  expect(engine.getRenderWidth(true)).toBe(670);
  expect(engine.getRenderHeight()).toBe(402);
  // Pixels of the page stay the same for everybody who picks or measures.
  expect(
    engine.getRenderWidth() * engine.getHardwareScalingLevel(),
  ).toBeCloseTo(1000);
  own.toScreen();
  expect(engine.getRenderWidth()).toBe(2000);
  expect(engine.getHardwareScalingLevel()).toBe(0.5);
  own.toWorld();
  expect(engine.getRenderWidth()).toBe(670);
});

it("tells the new size when only the world changes", () => {
  const engine = page(),
    own = createWorldResolution(engine),
    told = vi.fn();
  own.set(1, 1);
  own.live = true;
  engine.onResizeObservable.add(() => told(engine.getRenderWidth()));
  own.set(0.5, 1);
  expect(told.mock.calls).toEqual([[500]]);
  own.set(0.5, 1);
  expect(told).toHaveBeenCalledTimes(1);
});

it("has one WebGPU capture ready for the first camera draw, even with smoothing off", async () => {
  const engine = page();
  vi.spyOn(engine, "isWebGPU", "get").mockReturnValue(true);
  const scene = new Scene(engine),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    finish = prepareWorldAntialiasing(scene, camera, { initialMode: "off" });
  const captures = () =>
    engine.postProcesses.filter((p) => p.name === "sidereal-aa-scene");
  await vi.waitFor(() => expect(captures()[0]?.isReady()).toBe(true));
  const capture = captures()[0];
  const smoothing = finish();
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(camera._postProcesses.filter(Boolean)).toEqual([capture]);
  expect(captures()).toHaveLength(1);
  smoothing.dispose();
  expect(captures()).toHaveLength(0);
});

it("leaves temporal plugins and WebGL setup until the world has loaded", () => {
  for (const webgpu of [false, true]) {
    const engine = page();
    vi.spyOn(engine, "isWebGPU", "get").mockReturnValue(webgpu);
    const scene = new Scene(engine),
      camera = new FreeCamera("eye", Vector3.Zero(), scene);
    const before = scene.onBeforeRenderObservable.observers.length;
    prepareWorldAntialiasing(scene, camera, {
      initialMode: webgpu ? "taa" : "msaa",
    });
    expect(scene.onBeforeRenderObservable.observers).toHaveLength(before);
    expect(engine.postProcesses).toHaveLength(0);
  }
});

it("scales in one last pass, after every other effect, and only where the sizes differ", async () => {
  const engine = page(),
    own = createWorldResolution(engine);
  own.set(1, 1);
  const scene = new Scene(engine),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    smoothing = createAntialiasing(scene, camera, {
      initial: { mode: "msaa", samples: 4 },
    }),
    passes = () => camera._postProcesses.filter(Boolean).map((p) => p!.name);
  /** Frames until the shaders are there. */
  const frame = (scales: boolean) =>
    vi.waitFor(() => {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      expect(!!passes().at(-1)?.endsWith("-scale")).toBe(scales);
      expect(own.live).toBe(scales);
    });
  vi.spyOn(engine, "getCaps").mockReturnValue({
    ...engine.getCaps(),
    maxMSAASamples: 4,
  });
  await frame(false);
  own.set(0.67, 1);
  await frame(true);
  expect(passes()).toEqual(["sidereal-aa-scene-scale"]);
  // Another effect needs a smoothed picture before it, and the scaling after it.
  const other = new PassPostProcess("other", 1, camera);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(passes()).toEqual(["sidereal-aa-scene", "other", "sidereal-aa-scale"]);
  camera.detachPostProcess(other);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(passes()).toEqual(["sidereal-aa-scene-scale"]);
  smoothing.set({ mode: "off" });
  await vi.waitFor(() => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(passes()).toEqual(["sidereal-aa-scale"]);
  });
  own.set(1, 1);
  await frame(false);
  smoothing.dispose();
});

it("lets plain FXAA read the world directly but keeps late effects before it and scaling last", async () => {
  const engine = page(),
    own = createWorldResolution(engine);
  own.set(0.67, 1);
  const scene = new Scene(engine),
    camera = new FreeCamera("eye", Vector3.Zero(), scene),
    debug = createDebugFeatures(scene, []),
    smoothing = createAntialiasing(scene, camera, { initialMode: "fxaa" }),
    passes = () => camera._postProcesses.filter(Boolean).map((p) => p!.name),
    frame = () => scene.onBeforeRenderObservable.notifyObservers(scene),
    full = ["sidereal-aa-scene", "sidereal-aa-fxaa", "sidereal-aa-scale"];
  await vi.waitFor(() => {
    frame();
    expect(passes()).toEqual(full);
  });
  debug.toggle("directFxaa");
  frame();
  expect(passes()).toEqual(full.slice(1));
  const late = new PassPostProcess("display", 1, camera);
  scene.onBeforeCameraRenderObservable.notifyObservers(camera);
  expect(passes()).toEqual([full[0], "display", ...full.slice(1)]);
  camera.detachPostProcess(late);
  frame();
  expect(passes()).toEqual(full.slice(1));
  debug.reset();
  frame();
  expect(passes()).toEqual(full);
  debug.dispose();
  smoothing.dispose();
});

it("keeps glow off while boarding and restores only the current ship", () => {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine),
    old = new GlowLayer("parked", scene),
    debug = createDebugFeatures(scene, []);
  debug.toggle("glow");
  expect(old.isEnabled).toBe(false);
  setGlowLayerEnabled(scene, old, false);
  const ship = new GlowLayer("loaded behind hatch", scene);
  setGlowLayerEnabled(scene, ship, true);
  expect(ship.isEnabled).toBe(false);
  setGlowLayerEnabled(scene, ship, false);
  debug.afterFrame();
  expect(setGlowLayerEnabled(scene, ship, true)).toBe(false);
  expect(ship.isEnabled).toBe(false);
  debug.afterFrame();
  debug.toggle("glow");
  expect(old.isEnabled).toBe(false);
  expect(ship.isEnabled).toBe(true);
  expect(setGlowLayerEnabled(scene, ship, false)).toBe(true);
  expect(ship.isEnabled).toBe(false);
  debug.dispose();
  scene.dispose();
});
