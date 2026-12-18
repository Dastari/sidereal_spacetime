import { expect, test, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createRenderDiagnostics, type RenderDiagnostics } from "./diagnostics";
import { captureSettings, summarizeFrames } from "./frame-capture";

test("a real-time window keeps stalls, missing GPU data and empty seconds distinct", () => {
  const frames = Array.from({ length: 100 }, (_, i) => ({
    atMs: i * 10,
    intervalMs: i === 0 ? undefined : i === 99 ? 141 : 10,
    gpuMs: undefined,
  }));
  const report = summarizeFrames(frames);
  expect(report.metrics.gpuMs).toBeNull();
  expect(report.metrics.intervalMs).toMatchObject({
    samples: 99,
    p95: 10,
    max: 141,
  });
  expect(report.worst[0].intervalMs).toBe(141);
  expect(report.timeline[1]).toMatchObject({ frames: 0, frameMs: null });
  expect(report.over50ms).toBe(1);
});
test("capture excludes unrelated projection and diagnostics fields", () => {
  const data = {
    planetBuild: { pendingBuilds: 1, details: "private" },
    debugOverlays: { collisionScopes: ["private"] },
    accountId: "private",
  } as unknown as RenderDiagnostics;
  expect(JSON.stringify(captureSettings(data))).not.toContain("private");
});
test("close and reopen F3 during capture, export once, restart and dispose", () => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const d = createRenderDiagnostics(scene);
  const c = d.controls(d.latest);
  try {
    d.read(true);
    scene.onAfterRenderObservable.notifyObservers(scene);
    c.start();
    vi.advanceTimersByTime(100);
    d.recordFrameCpu(20, 4, 100, 14);
    d.read(false);
    vi.advanceTimersByTime(100);
    d.recordFrameCpu(50, 3, 200, 44, {
      ageMs: 210,
      bufferMs: 0,
      targetMs: 180,
      held: true,
    });
    c.start();
    expect(c.remainingMs()).toBe(9800);
    vi.advanceTimersByTime(9800);
    expect(c.remainingMs()).toBe(0);
    expect(d.latest()).toBeUndefined();
    const report = JSON.parse(c.json()!);
    expect(report.frames).toBe(2);
    expect(report.metrics.flightAgeMs).toMatchObject({ samples: 1, max: 210 });
    expect(report.timeline[0].flightHolds).toBe(1);
    expect(report.worst[0]).toMatchObject({
      flightHeld: 1,
      flightBufferMs: 0,
      flightTargetMs: 180,
    });
    expect(report.metrics.renderMs.max).toBe(44);
    expect(report.metrics.intervalMs.mean).toBe(100);
    expect(report.metrics.betweenFramesMs.mean).toBe(80);
    expect(report.gpuTiming).toBe("unavailable");
    d.read(true);
    c.start();
    expect(c.json()).toBeUndefined();
    d.dispose();
    vi.advanceTimersByTime(10001);
    expect(c.json()).toBeUndefined();
  } finally {
    d.dispose();
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});

test("GPU samples arrive asynchronously and are counted once, in milliseconds", () => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const counter = { count: 20, current: 2000000 };
  Object.assign(engine, {
    getInfo: () => ({
      vendor: "test",
      renderer: "adapter",
      version: "1",
      other: "private",
    }),
    getGPUFrameTimeCounter: () => counter,
  });
  const d = createRenderDiagnostics(scene);
  const c = d.controls(d.latest);
  try {
    d.read(true);
    c.start();
    d.recordFrameCpu(10, 2, 20, 8);
    counter.count++;
    d.recordFrameCpu(11, 2, 40, 9);
    d.recordFrameCpu(10, 2, 60, 8);
    vi.advanceTimersByTime(10000);
    const report = JSON.parse(c.json()!);
    expect(report.renderer).toEqual({
      vendor: "test",
      renderer: "adapter",
      version: "1",
    });
    expect(report.metrics.gpuMs).toMatchObject({ samples: 1, mean: 2 });
    expect(report.gpuTiming).toBe("asynchronous");
  } finally {
    d.dispose();
    scene.dispose();
    engine.dispose();
    vi.useRealTimers();
  }
});
