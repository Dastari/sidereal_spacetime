import { WebGPUEngine } from "@babylonjs/core/Engines/webgpuEngine";
// TAA/prepass need MRT, which Babylon's tree-shaken engine entry does not register.
import "@babylonjs/core/Engines/WebGPU/Extensions/engine.multiRender";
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

/** Compiler assets are bundled from the pinned Babylon dependency, never a CDN. */
export async function createWebGPUEngine(
  canvas: HTMLCanvasElement,
  onFailure?: WebGPUFailureHandler,
  deviceLoss: "restore" | "fallback" = "restore",
) {
  if (!(await WebGPUEngine.IsSupportedAsync)) return undefined;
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
      { jsPath: glslangJs, wasmPath: glslangWasm },
      { jsPath: twgslJs, wasmPath: twgslWasm },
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
