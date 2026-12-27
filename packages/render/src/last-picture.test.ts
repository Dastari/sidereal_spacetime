import type { Scene } from "@babylonjs/core/scene";
import { expect, test, vi } from "vitest";
import { drawInterface } from "./interface-work";
import { arrivalView, createLastPicture } from "./last-picture";

test("the last picture goes for somebody who is at the helm before the first picture of the rooms", () => {
  expect(arrivalView({ interior: false }, true)).toBe("outside");
  expect(arrivalView({ interior: true }, true)).toBe("inside");
  // Still on the way, or the ship does not stand yet.
  expect(
    arrivalView({ interior: false, awaitingInterior: true }, true),
  ).toBeUndefined();
  expect(arrivalView({ interior: true }, false)).toBeUndefined();
});

vi.mock("@babylonjs/core/Materials/Textures/dynamicTexture", () => ({
  DynamicTexture: class {
    getContext() {
      return { fillRect() {}, drawImage() {} };
    }
    update() {}
  },
}));
vi.mock("@babylonjs/core/Layers/layer", () => ({
  Layer: class {
    color = { a: 1 };
    isReady = () => true;
    render = vi.fn();
    constructor(_name: string, _url: null, scene: { layers: unknown[] }) {
      scene.layers.push(this);
    }
  },
}));

test("resize redraws both layers immediately even between interface ticks", () => {
  const engine = {
    getRenderingCanvas: () => ({}),
    getRenderWidth: () => 480,
    getRenderHeight: () => 270,
    getDepthBuffer: () => true,
    setDepthBuffer: vi.fn(),
    setViewport: vi.fn(),
    beginFrame() {},
    endFrame() {},
  };
  const scene = {
    getEngine: () => engine,
    layers: [],
    render: vi.fn(),
  } as unknown as Scene;
  const paint = vi.fn();
  drawInterface.set(scene, paint);
  const picture = createLastPicture(scene);
  expect(picture.take()).toBe(true);
  picture.draw(0);
  picture.draw(10);
  expect(paint).toHaveBeenCalledTimes(1);
  picture.draw(20, true);
  expect(paint).toHaveBeenCalledTimes(2);
  expect(scene.layers[0]!.render).toHaveBeenCalledTimes(2);
  expect(engine.setViewport).toHaveBeenLastCalledWith(
    expect.objectContaining({ width: 1, height: 1 }),
  );
  expect(engine.setDepthBuffer).toHaveBeenLastCalledWith(true);
  expect(scene.render).toHaveBeenCalledOnce();
  picture.frame(true, 0.01);
  expect(picture.draw(30, true)).toBe(false);
});
