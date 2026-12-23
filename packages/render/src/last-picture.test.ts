import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Layer } from "@babylonjs/core/Layers/layer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createLastPicture } from "./last-picture";

const context = {
  fillRect: vi.fn(),
  drawImage: vi.fn(),
  fillStyle: "",
  getImageData: vi.fn(),
};
function setup() {
  vi.stubGlobal("OffscreenCanvas", undefined);
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0, getContext: () => context }),
  });
  const engine = new NullEngine(),
    scene = new Scene(engine);
  new FreeCamera("camera", Vector3.Zero(), scene);
  const canvas = {} as HTMLCanvasElement;
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(canvas);
  const hud = new Layer("game-interface", null, scene, false);
  hud.applyPostProcess = false;
  return { engine, scene, hud, canvas, picture: createLastPicture(scene) };
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("keeps the picture without the interface, and under it", () => {
  const { scene, hud, canvas, picture } = setup();
  const seen: boolean[] = [];
  scene.onBeforeRenderObservable.add(() => void seen.push(hud.isEnabled));
  expect(picture.take()).toBe(true);
  expect(seen).toEqual([false]);
  expect(hud.isEnabled).toBe(true);
  expect(context.drawImage.mock.calls[0]![0]).toBe(canvas);
  expect(scene.layers.map(({ name }) => name)).toEqual([
    "last-picture",
    "game-interface",
  ]);
  // A second change of place still shows the first picture.
  expect(picture.take()).toBe(true);
  expect(seen.length).toBe(1);
});

it("stays until the next place is ready, then fades", () => {
  const { scene, picture } = setup();
  picture.take();
  for (let i = 0; i < 100; i++) picture.frame(false, 0.1);
  expect(picture.active).toBe(true);
  expect(scene.layers[0]!.color.a).toBe(1);
  picture.frame(true, 0.1);
  expect(scene.layers[0]!.color.a).toBeCloseTo(0.6);
  picture.frame(true, 0.1);
  picture.frame(true, 0.1);
  expect(picture.active).toBe(false);
  expect(scene.layers.length).toBe(1);
});

it("does not hide the game for ever, and does not fade with reduced motion", () => {
  const { picture } = setup();
  picture.take();
  // Long frames say that the computer is busy; they count for a second each.
  for (let i = 0; i < 29; i++) picture.frame(false, 20);
  expect(picture.active).toBe(true);
  for (let i = 0; i < 20; i++) picture.frame(false, 1);
  expect(picture.active).toBe(false);
  picture.take();
  picture.frame(true, 0.016, true);
  expect(picture.active).toBe(false);
});

it("goes on without a picture when the canvas cannot be read", () => {
  const { engine, hud, picture } = setup();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  context.drawImage.mockImplementationOnce(() => {
    throw Error("tainted");
  });
  expect(picture.take()).toBe(false);
  expect(hud.isEnabled).toBe(true);
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(null);
  expect(picture.take()).toBe(false);
  expect(picture.active).toBe(false);
});

it("takes a new picture of what is seen when the last one is already going", () => {
  const { scene, hud, picture } = setup();
  picture.take();
  picture.frame(true, 0.1);
  const old = scene.layers[0]!,
    seen: boolean[][] = [];
  scene.onBeforeRenderObservable.add(
    () => void seen.push([old.isEnabled, hud.isEnabled]),
  );
  expect(picture.take()).toBe(true);
  expect(seen).toEqual([[true, false]]);
  expect(scene.layers.map(({ name }) => name)).toEqual([
    "last-picture",
    "game-interface",
  ]);
  expect(scene.layers[0]).not.toBe(old);
  expect(scene.layers[0]!.color.a).toBe(1);
});
