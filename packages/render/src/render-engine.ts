import { Engine } from "@babylonjs/core/Engines/engine";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Effect } from "@babylonjs/core/Materials/effect";
import { guardLightFilter, quietWhenEnded } from "./ended-engine";
import { quietFreshMaterials } from "./fresh-materials";
import type { RenderBackend } from "./render-backend";
import type { WebGPUFailureHandler } from "./webgpu-backend";

export interface RenderEngineFactories {
  webgl(): AbstractEngine;
  webgpu(): Promise<AbstractEngine | undefined>;
}
/** A failed GPU context can lock the canvas to WebGPU. In that case the caller
 * must reload with WebGL on a fresh canvas; attempting another context cannot work. */
export async function chooseRenderEngine(
  requested: RenderBackend,
  factories: RenderEngineFactories,
) {
  // Babylon throws a shader program away with its last user. Deck, flight and
  // station order the lights of a mesh differently (pbr-light-budget.ts), so each
  // way back compiled the same programs again. Keep them as long as the engine.
  Effect.PersistentMode = true;
  if (requested === "webgl")
    return { engine: factories.webgl(), active: "webgl" as const };
  let reason = "WebGPU is unavailable in this browser. Using WebGL2.";
  try {
    const engine = await factories.webgpu();
    if (engine) return { engine, active: "webgpu" as const };
  } catch {
    reason = "WebGPU could not initialize. Using WebGL2.";
  }
  try {
    return { engine: factories.webgl(), active: "webgl" as const, reason };
  } catch {
    return {
      engine: undefined,
      active: "webgl" as const,
      reason,
      reloadWithWebGL: true as const,
    };
  }
}
export interface RenderEngineOptions {
  /** Retain the WebGL drawing buffer between frames. Keep `false` (default) for
   * the main game loop to avoid an extra full-screen blit/copy per frame; set
   * `true` only for capture harnesses that read back `canvas.toDataURL()` after
   * presentation. */
  preserveDrawingBuffer?: boolean;
}

/** Temporary, device-local experiment. Only the exact two-frame limit is supported. */
export function webgpuFrameLimit(search: string) {
  return new URLSearchParams(search).get("webgpuFramesInFlight") === "2"
    ? 2
    : 0;
}

export function createRenderEngine(
  canvas: HTMLCanvasElement,
  requested: RenderBackend,
  onWebGPUFailure?: WebGPUFailureHandler,
  options?: RenderEngineOptions,
) {
  guardLightFilter();
  quietFreshMaterials();
  const preserveDrawingBuffer = options?.preserveDrawingBuffer ?? false;
  return chooseRenderEngine(requested, {
    webgl: () =>
      // Scene AA is owned by antialiasing-pipeline. The presentation pass is a
      // resolved full-screen image, so a second multisampled target adds cost.
      quietWhenEnded(
        new Engine(canvas, false, {
          preserveDrawingBuffer,
          stencil: true,
          useLargeWorldRendering: true,
        }),
      ),
    webgpu: async () => {
      if (typeof navigator === "undefined" || !("gpu" in navigator))
        return undefined;
      const { createWebGPUEngine } = await import("./webgpu-backend");
      const engine = await createWebGPUEngine(canvas, onWebGPUFailure);
      if (engine) {
        const search = globalThis.location?.search ?? "";
        engine.maxFramesInFlight = webgpuFrameLimit(search);
        // Reuse individual WebGPU commands. Babylon still selects and binds
        // each visible draw, updating its uniforms and checking its pipeline,
        // buffers and draw range before replay. No scene snapshot is needed.
        engine.compatibilityMode =
          new URLSearchParams(search).get("bundles") === "0";
      }
      return engine;
    },
  });
}
