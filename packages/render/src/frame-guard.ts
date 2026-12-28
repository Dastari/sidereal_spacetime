import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { Scene } from "@babylonjs/core/scene";
import { redactEffectText } from "./effect-errors";

/** Errors of whole pictures, for F3 and the copied report: words without private data, and a place in our files. */
export interface FrameErrors {
  total: number;
  /** Pictures without an end up to now. */
  inARow: number;
  kinds: { message: string; place?: string; count: number }[];
}

const MOST_KINDS = 16;
/** So long without one good picture, and nobody waits for the next any more. */
const STUCK_MS = 2500,
  STUCK_PICTURES = 10;

/** File, line and column of the innermost call: the name of the file only, never where it lies. */
const placeOf = (error: unknown) =>
  /([\w.-]+\.[jt]sx?)(?:\?[^:\s)]*)?:(\d+):(\d+)/
    .exec((error as Error | undefined)?.stack ?? "")
    ?.slice(1)
    .join(":");

/** What a picture borrows from the scene and the engine and gives back at its end. */
function borrowed(scene: Scene, engine: AbstractEngine) {
  const image = scene.imageProcessingConfiguration as unknown as {
      _applyByPostProcess: boolean;
    },
    { cullBackFaces } = engine as unknown as { cullBackFaces: boolean | null },
    was = {
      _activeCamera: scene.activeCamera,
      clipPlane: scene.clipPlane,
      _mirroredCameraPosition: scene._mirroredCameraPosition,
      _viewHistoryIsReadOnly: scene._viewHistoryIsReadOnly,
      _intermediateRendering: false,
    },
    apply = image._applyByPostProcess,
    ubo = scene._singleViewSceneUbo;
  return () => {
    Object.assign(scene, was);
    image._applyByPostProcess = apply;
    if (ubo) scene.setSceneUniformBuffer(ubo);
    Object.assign(engine, { cullBackFaces });
  };
}

/** Brings the graphics card back to where a picture begins: the canvas as target, no pass open, nothing cut off
 * or masked. Babylon then ends the picture as always, which on WebGPU sends what was drawn so far. */
const settle: readonly ((engine: AbstractEngine) => void)[] = [
  (engine) => (engine.currentRenderPassId = 0),
  // Ends an open pass. `true`: without beginning one on the canvas for it (WebGPU).
  (engine) => engine.restoreDefaultFramebuffer(true),
  (engine) =>
    (engine as Partial<{ disableScissor(): void }>).disableScissor?.(),
  // Depth, stencil, blending and colour mask too.
  (engine) => engine.wipeCaches(true),
];

/**
 * One error in one picture must not end the game: Babylon asks for the next picture only after this one, so an
 * error that leaves the loop stops the picture for good. Each kind of error is written to the console once.
 */
export function guardFrames(
  scene: Scene,
  draw: () => void,
  on: {
    /** A picture without an end. What was kept from it cannot be trusted. */
    readonly broken?: () => void;
    /** No picture has come to its end for a while, or one has again. */
    readonly stuck?: (stuck: boolean) => void;
  } = {},
  now: () => number = () => performance.now(),
) {
  const engine = scene.getEngine(),
    kinds = new Map<string, FrameErrors["kinds"][number]>();
  let total = 0,
    inARow = 0,
    since = 0,
    stuck = false;
  const note = (error: unknown) => {
    const message =
        redactEffectText(
          String((error as Error | undefined)?.message ?? error),
        ) || "Unknown error",
      place = placeOf(error),
      key = `${message}\n${place}`,
      known = kinds.get(key);
    total++;
    if (known) known.count++;
    else if (kinds.size < MOST_KINDS) {
      kinds.set(key, { message, place, count: 1 });
      console.error("A picture was not finished", error);
    }
  };
  const attempt = (work: (() => void) | undefined) => {
    try {
      work?.();
    } catch (error) {
      note(error);
    }
  };
  return {
    frame() {
      const giveBack = borrowed(scene, engine);
      try {
        draw();
        inARow = 0;
        if (stuck) on.stuck?.((stuck = false));
      } catch (error) {
        note(error);
        if (engine.isDisposed) return;
        attempt(giveBack);
        for (const step of settle) attempt(() => step(engine));
        attempt(on.broken);
        if (!inARow++) since = now();
        else if (
          !stuck &&
          inARow >= STUCK_PICTURES &&
          now() - since >= STUCK_MS
        )
          attempt(() => on.stuck?.((stuck = true)));
      }
    },
    errors: (): FrameErrors | undefined =>
      total
        ? {
            total,
            inARow,
            kinds: Array.from(kinds.values(), (k) => ({ ...k })),
          }
        : undefined,
  };
}
