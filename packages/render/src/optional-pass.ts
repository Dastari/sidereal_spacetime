/**
 * A pass that only adds something to the picture. When the graphics card refuses its shader (#1688) the
 * game goes on without it: no other drawing way for the whole game, no reload, one line in the log.
 */
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { PostProcess } from "@babylonjs/core/PostProcesses/postProcess";
import type { Scene } from "@babylonjs/core/scene";
import { prepareJumpQuad } from "./environment/jump-quad";
import {
  getWebGPUPipelinePrewarm,
  isWebGPUPipelineEngine,
} from "./webgpu-pipeline-prewarm";
import { canPrewarmIsolated } from "./webgpu-pipeline-prewarm-mrt";

const optional = new WeakSet<Effect>();
export const isOptionalEffect = (effect: Effect) => optional.has(effect);

type Checked = Pick<GPUShaderModule, "getCompilationInfo">;
/** Babylon calls an effect ready before the card has read it. Drawn then, a refused shader stops the picture. */
async function accepted(effect: Effect) {
  const { stages } = (effect.getPipelineContext() ?? {}) as {
    stages?: Partial<Record<string, { module: Checked } | null>>;
  };
  const read = await Promise.all(
    [stages?.vertexStage, stages?.fragmentStage].map((stage) =>
      stage?.module.getCompilationInfo(),
    ),
  );
  return !read.some((info) => info?.messages.some((m) => m.type === "error"));
}

/** A card that is gone answers every question with an error. */
const gone = (engine: AbstractEngine) =>
  Promise.race([
    (engine as { _device?: GPUDevice })._device?.lost.then(() => true),
    new Promise<boolean>((done) => setTimeout(done, 0, false)),
  ]);

/** Call it with a pass that was just made. */
export function optionalPass(pass: PostProcess) {
  const effect = pass.getEffect();
  let state: "new" | "asked" | "good" | "refused" = "new";
  optional.add(effect);
  const refuse = async () => {
    // The next card is asked again.
    if (await gone(pass.getEngine())) {
      state = "new";
      return;
    }
    if (state === "refused") return;
    state = "refused";
    console.warn(
      `Left out of the picture, its shader is refused: ${pass.name}`,
    );
  };
  effect.onErrorObservable.add(refuse);
  return {
    /** It may go on the camera. */
    ready() {
      if (state === "good") return pass.isReady();
      if (state !== "new" || !pass.isReady()) return false;
      if (!pass.getEngine().isWebGPU) state = "good";
      else {
        state = "asked";
        accepted(effect).then((ok) => {
          if (!ok) return refuse();
          if (state === "asked") state = "good";
        }, refuse);
      }
      return state === "good";
    },
    /** Nothing more to wait for: it is ready, or it will never be. */
    settled() {
      return this.ready() || state === "refused";
    },
  };
}

/** What stands around a full-screen pass that is on the camera only now and then. */
export interface PassTargets {
  /** The pass before it. */
  readonly capture: PostProcess | undefined;
  /** Another pass follows. */
  readonly beforeFinalPass: boolean;
}

/** The pipelines for a pass that comes to the camera later: its own, and that of the pass before it, which then
 * draws into another target. One in each call; true when there is nothing left. Other smoothing puts another
 * pass before it or behind it: call it again then. */
export function createPassPreparation(scene: Scene, name: string) {
  const engine = scene.getEngine(),
    asked = new Set<string>();
  return (own: PostProcess, targets?: PassTargets) => {
    if (
      !isWebGPUPipelineEngine(engine) ||
      !canPrewarmIsolated(engine) ||
      !getWebGPUPipelinePrewarm(scene)?.snapshot().prewarmEnabled
    )
      return true;
    let waits = false;
    // Capture writes into the input of the pass. The pass writes into another
    // RGBA8 input if scaling or FXAA follows.
    for (const [pass, intermediate] of [
      [targets?.capture, true],
      [own, !!targets?.beforeFinalPass],
    ] as const) {
      if (!pass) continue;
      const effect = pass.getEffect(),
        sampleCount = intermediate ? 1 : (engine.currentSampleCount ?? 1),
        key = [effect.uniqueId, intermediate, sampleCount].join();
      if (asked.has(key)) continue;
      if (!pass.isReady()) {
        waits = true;
        continue;
      }
      asked.add(key);
      try {
        prepareJumpQuad(
          scene,
          name,
          effect,
          intermediate
            ? { colorFormat: "rgba8unorm", sampleCount, invertY: true }
            : { sampleCount, invertY: false },
          intermediate,
        );
      } catch (error) {
        console.warn(name + " will build on first use", error);
      }
      return false;
    }
    return !waits;
  };
}
