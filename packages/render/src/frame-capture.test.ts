import { expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { SceneInstrumentation } from "@babylonjs/core/Instrumentation/sceneInstrumentation";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { createFrameCapture } from "./frame-capture";
import { interfaceWork, materialScanWork } from "./interface-work";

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

it("says what the interface painted for during the recording, not before it", () => {
  vi.useFakeTimers();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const instrument = new SceneInstrumentation(scene);
  const capture = createFrameCapture(scene, () => {});
  const causes = new Map([
    ["size", 4],
    ["vitals", 2],
  ]);
  interfaceWork.set(scene, () => ({
    repaints: 0,
    uploadedBytes: 0,
    causes,
  }));
  try {
    capture.start(instrument, () => undefined);
    capture.record(performance.now(), 5, 2, 3);
    causes.set("vitals", 3).set("clock", 7);
    capture.record(performance.now() + 16, 5, 2, 3);
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(capture.json()!).interfaceCauses).toEqual({
      clock: 7,
      vitals: 1,
    });
  } finally {
    capture.dispose();
    instrument.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});

it("keeps recent uninstrumented frames separate, even across consecutive recordings", () => {
  vi.useFakeTimers();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const instrument = new SceneInstrumentation(scene);
  const capture = createFrameCapture(scene, () => {});
  try {
    vi.advanceTimersByTime(5000);
    const now = performance.now();
    for (let n = 122; n > 0; n--)
      capture.record(now - n * 10, n > 120 ? 90 : 8, 2, 6);
    capture.start(instrument, () => undefined);
    capture.record(performance.now(), 15, 4, 11);
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(capture.json()!)).toMatchObject({
      frames: 1,
      metrics: { cpuMs: { mean: 15 } },
      beforeCapture: {
        frames: 120,
        fps: 100,
        intervalMs: { samples: 119, mean: 10 },
        betweenFramesMs: { samples: 119, mean: 2 },
        cpuMs: { mean: 8 },
        updateMs: { mean: 2 },
      },
    });
    capture.record(performance.now(), 8, 2, 6);
    vi.advanceTimersByTime(3000);
    capture.record(performance.now(), 8, 2, 6);
    capture.start(instrument, () => undefined);
    vi.advanceTimersByTime(10000);
    expect(JSON.parse(capture.json()!).beforeCapture).toBeNull();
  } finally {
    capture.dispose();
    instrument.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});

it("samples the computer once per occupied second and ranks material rescan reasons", () => {
  vi.useFakeTimers();
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const instrument = new SceneInstrumentation(scene);
  const capture = createFrameCapture(scene, () => {});
  try {
    capture.start(instrument, () => undefined);
    const start = performance.now();
    const scans = materialScanWork.get(scene)!;
    scans.rescans = 4;
    scans.reasons = { lightList: 1, dirtyShader: 3 };
    capture.record(start, 5, 2, 3);
    capture.record(start + 16, 7, 4, 3);
    capture.record(start + 2050, 12, 5, 7);
    vi.advanceTimersByTime(10000);
    const { timeline, metrics, materialScans } = JSON.parse(capture.json()!);
    expect(metrics.probeMs.samples).toBe(2);
    expect(timeline[0]).toMatchObject({
      updateMs: 3,
      renderMs: 3,
      probeMs: expect.any(Number),
    });
    expect(timeline[1].probeMs).toBeNull();
    expect(timeline[2]).toMatchObject({
      updateMs: 5,
      renderMs: 7,
      probeMs: expect.any(Number),
    });
    expect(Object.entries(materialScans.reasons)).toEqual([
      ["dirtyShader", 3],
      ["lightList", 1],
    ]);
    expect(materialScanWork.has(scene)).toBe(false);
  } finally {
    capture.dispose();
    instrument.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});
