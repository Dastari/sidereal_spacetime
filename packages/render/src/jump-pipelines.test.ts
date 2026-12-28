import { expect, it } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import {
  labelJumpShader,
  observeJumpDraws,
  type JumpDraws,
} from "./jump-pipelines";

it("reports only known jump draws and anonymous misses, then removes the observer", () => {
  class Cache {
    static NumCacheMiss = 0;
    getRenderPipeline(
      _fill: number,
      effect: { name: object; missing?: boolean },
    ) {
      if (effect.missing) Cache.NumCacheMiss++;
      return effect;
    }
  }
  const cache = new Cache();
  const engine = {
    isWebGPU: true,
    _cacheRenderPipeline: cache,
  } as unknown as AbstractEngine;
  let frame: JumpDraws = {};
  const remove = observeJumpDraws(engine, () => frame);
  const sky = { name: { fragmentSource: "private" } };
  labelJumpShader(sky.name, "jump-sky");
  expect(cache.getRenderPipeline(0, sky)).toBe(sky);
  cache.getRenderPipeline(0, { name: sky.name, missing: true });
  cache.getRenderPipeline(0, { name: {}, missing: true });
  cache.getRenderPipeline(0, { name: {} });
  expect(frame).toEqual({
    "jump-sky": { hits: 1, misses: 1 },
    other: { hits: 0, misses: 1 },
  });
  frame = {};
  remove!();
  cache.getRenderPipeline(0, sky);
  expect(frame).toEqual({});
  expect(Object.hasOwn(cache, "getRenderPipeline")).toBe(false);
});
