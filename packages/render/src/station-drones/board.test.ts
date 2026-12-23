import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { DynamicTexture } from "@babylonjs/core/Materials/Textures/dynamicTexture";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it, vi } from "vitest";
import { createArenaBoard } from "./board";

afterEach(() => vi.unstubAllGlobals());
it("has its picture from the start, so that a player far from the arena can enter", () => {
  // A canvas that takes every call and draws nothing.
  const context = new Proxy({} as Record<PropertyKey, unknown>, {
    get: (target, key) => Reflect.get(target, key) ?? (() => {}),
  });
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext = () => context;
  }
  vi.stubGlobal("OffscreenCanvas", Canvas);
  const engine = new NullEngine();
  engine.createCanvas = (w, h) => new Canvas(w, h) as never;
  // The engine calls a texture ready after its first update, and the scene waits for all.
  const drawn = vi.spyOn(DynamicTexture.prototype, "update");
  const scene = new Scene(engine);
  createArenaBoard(scene, new TransformNode("station", scene), {
    x: 0,
    y: 0,
    z: 3,
    facing: 0,
  });
  expect(drawn).toHaveBeenCalledOnce();
  engine.dispose();
});
