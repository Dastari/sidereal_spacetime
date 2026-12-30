import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
// TAA/prepass need MRT, which Babylon's tree-shaken engine entry does not register.
import "@babylonjs/core/Engines/WebGPU/Extensions/engine.multiRender";
import { Tools } from "@babylonjs/core/Misc/tools";
import glslangJs from "@babylonjs/core/assets/glslang/glslang.js?url";
import glslangWasm from "@babylonjs/core/assets/glslang/glslang.wasm?url";
import twgslJs from "@babylonjs/core/assets/twgsl/twgsl.js?url";
import twgslWasm from "@babylonjs/core/assets/twgsl/twgsl.wasm?url";
import { isOptionalEffect } from "./optional-pass";

/** Called once with a short reason when WebGPU cannot render the scene correctly. */
export type WebGPUFailureHandler = (reason: string) => void;

type EngineInternals = {
  _compileRawShaderToSpirV(source: string, stage: string): unknown;
  _device?: GPUDevice;
};

interface PreparedCompilers {
  glslang?: unknown;
  twgsl?: unknown;
}

let compilersPromise: Promise<PreparedCompilers> | undefined;
let readyCompilers: PreparedCompilers | undefined;

/** @internal Test helper to reset cached compiler preload state. */
export function __resetWebGPUCompilersForTest() {
  compilersPromise = undefined;
  readyCompilers = undefined;
}

/** Preload and initialize Babylon's glslang + twgsl WASM translators ahead of
 * `createWebGPUEngine` so entering the world does not wait on script/WASM fetch
 * and compilation. Safe to call on any browser (no-op without WebGPU).
 * If either compiler fails to load, the in-flight promise clears so a later
 * call can retry; `createWebGPUEngine` never blocks on a pending or hung load. */
export function prepareWebGPUCompilers(): Promise<PreparedCompilers> {
  if (
    typeof navigator === "undefined" ||
    !("gpu" in navigator) ||
    typeof document === "undefined"
  ) {
    return Promise.resolve({});
  }
  if (readyCompilers?.glslang && readyCompilers?.twgsl) {
    return Promise.resolve(readyCompilers);
  }
  return (compilersPromise ??= (async (): Promise<PreparedCompilers> => {
    const scope = globalThis as unknown as {
      glslang?: (wasmPath: string) => Promise<unknown>;
      twgsl?: (wasmPath: string) => Promise<unknown>;
    };
    const [glslangResult, twgslResult] = await Promise.allSettled([
      (async () => {
        if (readyCompilers?.glslang) return readyCompilers.glslang;
        if (!scope.glslang) await Tools.LoadBabylonScriptAsync(glslangJs);
        if (!scope.glslang) throw new Error("glslang unavailable");
        return await scope.glslang(Tools.GetBabylonScriptURL(glslangWasm));
      })(),
      (async () => {
        if (readyCompilers?.twgsl) return readyCompilers.twgsl;
        if (!scope.twgsl) await Tools.LoadBabylonScriptAsync(twgslJs);
        if (!scope.twgsl) throw new Error("twgsl unavailable");
        return await scope.twgsl(Tools.GetBabylonScriptURL(twgslWasm));
      })(),
    ]);
    const glslang =
      glslangResult.status === "fulfilled" ? glslangResult.value : undefined;
    const twgsl =
      twgslResult.status === "fulfilled" ? twgslResult.value : undefined;
    if (glslang || twgsl) {
      readyCompilers = {
        ...readyCompilers,
        ...(glslang ? { glslang } : {}),
        ...(twgsl ? { twgsl } : {}),
      };
    }
    if (!readyCompilers?.glslang || !readyCompilers?.twgsl) {
      // Allow a subsequent call to retry any compiler that failed or was blocked.
      compilersPromise = undefined;
    }
    return readyCompilers ?? {};
  })());
}

/** Compiler assets are bundled from the pinned Babylon dependency, never a CDN. */
export async function createWebGPUEngine(
  canvas: HTMLCanvasElement,
  onFailure?: WebGPUFailureHandler,
  deviceLoss: "restore" | "fallback" = "restore",
) {
  if (!(await WebGPUEngine.IsSupportedAsync)) return undefined;
  // Pass compilers only if prewarm already finished; never block engine init
  // on a slow, hung, or blocked prewarm load.
  const compilers = readyCompilers;
  const engine = new WebGPUEngine(canvas, {
    // Preserve scene-target MSAA; the resolved presentation image needs no MSAA.
    antialias: false,
    stencil: true,
    useLargeWorldRendering: true,
    // Editors that replace their canvas on failure must not race Babylon's
    // asynchronous device restoration on the discarded canvas.
    doNotHandleContextLost: !!onFailure && deviceLoss === "fallback",
    // Request the adapter's limits rather than the WebGPU defaults: per-stage uniform
    // buffers bound how many lights Babylon lets a material use under WebGPU.
    setMaximumLimits: true,
    // Babylon keeps only what the adapter offers. Costs nothing until the
    // performance window asks for the time a frame takes on the graphics card.
    deviceDescriptor: { requiredFeatures: ["timestamp-query"] },
  });
  try {
    await engine.initAsync(
      {
        jsPath: glslangJs,
        wasmPath: glslangWasm,
        ...(compilers?.glslang
          ? { glslang: Promise.resolve(compilers.glslang) }
          : {}),
      },
      {
        jsPath: twgslJs,
        wasmPath: twgslWasm,
        ...(compilers?.twgsl ? { twgsl: compilers.twgsl } : {}),
      },
    );
    // The first canvas draw presents the scene after the offscreen passes.
    // Fold its clear into that draw. Raw canvas copies happen after endFrame.
    engine.lazyCanvasClear = true;
    if (onFailure) watchWebGPUFailures(engine, onFailure);
    return engine;
  } catch (error) {
    engine.dispose();
    throw error;
  }
}

/**
 * Reports the failures that leave a WebGPU scene visibly broken: a GLSL shader glslang
 * rejects (Babylon otherwise only logs an unhandled rejection), an invalid shader module or
 * render pipeline, and a lost device. The failing shader is logged with line numbers.
 * A refused shader is judged once Babylon names its effect: a pass the game can do without is no failure.
 */
export function watchWebGPUFailures(
  engine: WebGPUEngine,
  onFailure: WebGPUFailureHandler,
) {
  let reported = false;
  const fail = (reason: string) => {
    if (reported) return;
    reported = true;
    onFailure(reason);
  };
  const internals = engine as unknown as EngineInternals;
  const compile = internals._compileRawShaderToSpirV.bind(engine);
  internals._compileRawShaderToSpirV = (source, stage) => {
    try {
      return compile(source, stage);
    } catch (error) {
      console.error(
        `WebGPU ${stage} shader failed to compile (glslang log above):\n` +
          source
            .split("\n")
            .map((line, i) => `${String(i + 1).padStart(4)}: ${line}`)
            .join("\n"),
      );
      throw error;
    }
  };
  engine.onEffectErrorObservable.add(({ effect, errors }) => {
    if (!isOptionalEffect(effect))
      fail(`shader refused: ${errors.split("\n")[0]!.slice(0, 120)}`);
  });
  internals._device?.addEventListener("uncapturederror", (event) => {
    const message = (event as GPUUncapturedErrorEvent).error?.message ?? "";
    // Does not say whose shader it is: the observer above hears of the same error with its effect.
    if (/parsing WGSL|CreateShaderModule/.test(message)) return;
    if (/ShaderModule|RenderPipeline|WGSL/i.test(message))
      fail(`invalid shader pipeline: ${message.split("\n")[0]!.slice(0, 120)}`);
  });
  if (engine.doNotHandleContextLost) {
    // Babylon only emits onContextLostObservable when auto-restore is active.
    void internals._device?.lost.then(() => {
      if (!engine.isDisposed) fail("GPU device lost");
    });
  } else {
    engine.onContextLostObservable.addOnce(() => fail("GPU device lost"));
  }
}
