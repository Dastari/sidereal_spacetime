import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { HDRFiltering } from "@babylonjs/core/Materials/Textures/Filtering/hdrFiltering";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { guardLightFilter, quietWhenEnded } from "./ended-engine";

test("what arrives late for an ended view leaves the graphics context of the next view alone", async () => {
  const bindTexture = vi.fn(),
    createTexture = vi.fn(() => ({})),
    engine = quietWhenEnded(new NullEngine()),
    context = () => (engine as unknown as { _gl: WebGL2RenderingContext })._gl;
  Object.assign(engine, {
    _gl: {
      TEXTURE_2D: 3553,
      bindTexture,
      createTexture,
      isContextLost: () => false,
    },
  });
  context().bindTexture(context().TEXTURE_2D, context().createTexture());
  expect(bindTexture).toHaveBeenCalledTimes(1);

  // The light picture still waits for the program of its filter when the view ends.
  guardLightFilter();
  engine._features.allowTexturePrefiltering = true;
  const filter = new HDRFiltering(engine);
  let compiled = () => {};
  Object.assign(filter, {
    _createEffect: () => ({
      effect: {
        whenCompiledAsync: () =>
          new Promise<void>((resolve) => (compiled = resolve)),
      },
      dispose: () => {},
    }),
  });
  let picture: object | null = { width: 128 };
  const waiting = filter.prefilter({
    getInternalTexture: () => picture,
  } as unknown as BaseTexture);
  picture = null;
  engine.dispose();
  compiled();
  await waiting;

  context().bindTexture(context().TEXTURE_2D, context().createTexture());
  expect(bindTexture).toHaveBeenCalledTimes(1);
  expect(createTexture).toHaveBeenCalledTimes(1);
  expect(context().isContextLost()).toBe(true);
});
