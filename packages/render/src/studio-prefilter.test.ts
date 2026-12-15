import { test, vi, expect } from "vitest";
import type { Scene } from "@babylonjs/core/scene";
import { startStudioPrefilter, afterStudioPrefilter } from "./studio-prefilter";

test("rapid editor switches defer only the scene whose reflections are still filtering", async () => {
  const portrait = {} as Scene,
    arena = {} as Scene;
  const settle = startStudioPrefilter(portrait);
  const close = vi.fn(),
    immediate = vi.fn();
  afterStudioPrefilter(portrait, close);
  afterStudioPrefilter(arena, immediate);
  expect(close).not.toHaveBeenCalled();
  expect(immediate).toHaveBeenCalledOnce();
  settle();
  settle();
  await Promise.resolve();
  expect(close).toHaveBeenCalledOnce();
  afterStudioPrefilter(portrait, immediate);
  expect(immediate).toHaveBeenCalledTimes(2);
});
