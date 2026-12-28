import { expect, it } from "vitest";
import type { Scene } from "@babylonjs/core/scene";
import { labelJumpShader } from "./jump-pipelines";
import { visiblePipelines } from "./visible-pipelines";

it("records each visible synchronous creation and restores Babylon's factory at disposal", () => {
  const sky = { fragmentSource: "secret shader source" };
  labelJumpShader(sky, "jump-sky");
  const effect = { name: "pbr" as unknown, uniqueId: 42 };
  const material = { name: "hull", getEffect: () => effect };
  const pipeline = {};
  class Cache {
    _createRenderPipeline(
      _effect: unknown,
      _topology: string,
      _samples: number,
    ) {
      return pipeline;
    }
  }
  const cache = new Cache();
  const engine = { isWebGPU: true, _cacheRenderPipeline: cache };
  let view: string | undefined, dispose: () => void;
  const scene = {
    onDisposeObservable: {
      addOnce: (fn: () => void) => {
        dispose = fn;
      },
    },
    getEngine: () => engine,
    getCachedMaterial: () => material,
    getFrameId: () => 12,
  } as unknown as Scene;
  const entries = visiblePipelines(scene, () => view);
  const draw = () => cache._createRenderPipeline(effect, "triangle-list", 4);
  expect(draw()).toBe(pipeline);
  expect(entries).toEqual([]);
  view = "helm";
  draw();
  draw();
  expect(entries).toHaveLength(2);
  expect(entries?.[0]).toMatchObject({
    name: "pbr · hull",
    view,
    frame: 12,
    samples: 4,
    effectId: 42,
    atMs: expect.any(Number),
  });
  view = "jump";
  effect.name = sky;
  draw();
  expect(entries?.[2]?.name).toContain("jump-sky");
  expect(JSON.stringify(entries)).not.toContain("secret");
  dispose!();
  expect(Object.hasOwn(cache, "_createRenderPipeline")).toBe(false);
  expect(entries).toEqual([]);
  engine.isWebGPU = false;
  expect(visiblePipelines(scene, () => view)).toBeUndefined();
});
