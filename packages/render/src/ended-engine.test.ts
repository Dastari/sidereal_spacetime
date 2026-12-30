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

test("guardLightFilter skips prefiltering on a disposed engine or null pipeline context even if the texture still exists (#2964)", async () => {
  guardLightFilter();

  // Case 1: engine is already disposed when prefilter() begins while texture still has an internal texture.
  const alreadyDisposed = new NullEngine();
  alreadyDisposed._features.allowTexturePrefiltering = true;
  alreadyDisposed.dispose();
  const createEffect = vi.fn();
  const filter1 = new HDRFiltering(alreadyDisposed);
  Object.assign(filter1, { _createEffect: createEffect });
  const liveTexture = {
    getInternalTexture: () => ({ width: 64 }),
  } as unknown as BaseTexture;
  await filter1.prefilter(liveTexture);
  expect(createEffect).not.toHaveBeenCalled();

  // Case 2: engine disposes while awaiting whenCompiledAsync(), which resolves on a disposed engine
  // with effect.getPipelineContext() === null (the exact bindSamplers null.program path from #2964).
  const engine = new NullEngine();
  engine._features.allowTexturePrefiltering = true;
  const filter2 = new HDRFiltering(engine);
  let compiled = () => {};
  const applyEffectWrapper = vi.fn();
  Object.assign(filter2, {
    _createEffect: () => ({
      effect: {
        isDisposed: false,
        getPipelineContext: () => null,
        whenCompiledAsync: () =>
          new Promise<void>((resolve) => (compiled = resolve)),
      },
      dispose: () => {},
    }),
  });
  const waiting = filter2.prefilter(liveTexture);
  Object.assign(filter2, {
    _effectRenderer: {
      saveStates: vi.fn(),
      setViewport: vi.fn(),
      applyEffectWrapper,
      restoreStates: vi.fn(),
      dispose: vi.fn(),
    },
  });
  engine.dispose();
  compiled();
  await waiting;
  expect(applyEffectWrapper).not.toHaveBeenCalled();

  // Case 3: live engine with null pipeline context (e.g. force-disposed effect) does not call applyEffectWrapper.
  const liveEngine = new NullEngine();
  liveEngine._features.allowTexturePrefiltering = true;
  try {
    const filter3 = new HDRFiltering(liveEngine);
    const applyLiveNull = vi.fn();
    Object.assign(filter3, {
      _createEffect: () => ({
        effect: {
          isDisposed: true,
          getPipelineContext: () => null,
          whenCompiledAsync: () => Promise.resolve(),
        },
        dispose: () => {},
      }),
    });
    const p3 = filter3.prefilter(liveTexture);
    Object.assign(filter3, {
      _effectRenderer: {
        saveStates: vi.fn(),
        setViewport: vi.fn(),
        applyEffectWrapper: applyLiveNull,
        restoreStates: vi.fn(),
        dispose: vi.fn(),
      },
    });
    await p3;
    expect(applyLiveNull).not.toHaveBeenCalled();
  } finally {
    liveEngine.dispose();
  }
});

test("guardLightFilter does not hide exceptions from a live engine with a compiled pipeline context", async () => {
  guardLightFilter();
  const engine = new NullEngine();
  engine._features.allowTexturePrefiltering = true;
  try {
    const filter = new HDRFiltering(engine);
    Object.assign(filter, {
      _createEffect: () => ({
        effect: {
          isDisposed: false,
          getPipelineContext: () => ({ program: {} }),
          whenCompiledAsync: () => Promise.resolve(),
        },
        dispose: () => {},
      }),
    });
    const boom = new Error("real prefilter failure");
    const badTexture = {
      getInternalTexture: () => ({ width: 64 }),
      getSize: () => {
        throw boom;
      },
    } as unknown as BaseTexture;
    await expect(filter.prefilter(badTexture)).rejects.toBe(boom);
  } finally {
    engine.dispose();
  }
});
