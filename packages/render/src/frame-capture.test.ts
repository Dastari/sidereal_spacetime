import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { createFrameCapture } from "./frame-capture";

it("counts builds in the gap ending at the slow picture and stops listening afterwards", () => {
  vi.useFakeTimers();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const instrument = new SceneInstrumentation(scene);
  const capture = createFrameCapture(scene, () => {});
  try {
    const before = engine.onBeforeShaderCompilationObservable.observers.length;
    capture.start(instrument, () => undefined);
    const start = performance.now();
    capture.record(start, 5, 2, 3);
    new Texture(null, scene);
    engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
    capture.record(start + 16, 70, 5, 65);
    capture.record(start + 90, 4, 1, 3);
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(capture.json()!).longFrames).toMatchObject([
      { completionGapMs: 81, shaderCompilations: 1, texturesAdded: 1 },
    ]);
    vi.runOnlyPendingTimers();
    expect(engine.onBeforeShaderCompilationObservable.observers).toHaveLength(
      before,
    );
  } finally {
    capture.dispose();
    instrument.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});
