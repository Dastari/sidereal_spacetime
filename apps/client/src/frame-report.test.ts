import { afterEach, expect, test, vi } from "vitest";
import type { Scene } from "@babylonjs/core/scene";
import type { DbConnection } from "@sidereal/net";
import { frameWork, interfaceWork } from "@sidereal/render/interface-work";
import { createFrameReport } from "./frame-report";

afterEach(() => vi.unstubAllGlobals());
function setup() {
  const report = createFrameReport();
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.stubGlobal("document", new EventTarget());
  const engine = {
    isWebGPU: true,
    getRenderWidth: () => 3440,
    getRenderHeight: () => 1440,
    getCaps: () => ({ timerQuery: true }),
    getGPUFrameTimeCounter: () => counter,
  };
  const counter = { count: 1, current: 9000000 };
  const scene = {
    getEngine: () => engine,
    onDisposeObservable: { add: vi.fn(), remove: vi.fn() },
  } as unknown as Scene;
  let tick = 0;
  interfaceWork.set(scene, () => ({
    repaints: tick,
    paintMs: tick * 2,
    panelPixels: tick * 123,
  }));
  const conn = { db: {}, identity: "excluded" } as unknown as DbConnection;
  return {
    writeText,
    scene,
    counter,
    report,
    start: (allowed: () => boolean) => report.start(scene, conn, allowed),
    frame() {
      report.app(1);
      frameWork.get(scene)?.(20 * tick++, 12, 1, 8);
    },
  };
}

test("copies 300 intervals, excluding the closing frame and stale card samples", () => {
  const { report, frame, start, counter, writeText, scene } = setup();
  expect(start(() => true)).toBe(true);
  for (let i = 0; i < 300; i++) frame();
  expect(writeText).not.toHaveBeenCalled();
  counter.count++;
  frame();
  expect(writeText).toHaveBeenCalledOnce();
  const json = writeText.mock.calls[0]![0];
  expect(json).not.toContain("excluded");
  expect(JSON.parse(json)).toMatchObject({
    frames: 300,
    frameMs: { samples: 300, median: 20 },
    appMs: { mean: 1 },
    hudMs: { mean: 2 },
    panelPixels: { mean: 123 },
    sceneMs: { mean: 3 },
    renderMs: { mean: 6 },
    interpolationMs: { mean: 1 },
    waitMs: { mean: 7 },
    cardMs: { samples: 1, mean: 9 },
  });
  expect(frameWork.has(scene)).toBe(false);
  expect(report.active).toBe(false);
});

test("denied and revoked captures leave no meter or clipboard payload", () => {
  const { report, frame, start, writeText, scene } = setup();
  expect(start(() => false)).toBe(false);
  let allowed = true;
  start(() => allowed);
  frame();
  allowed = false;
  frame();
  expect(frameWork.has(scene)).toBe(false);
  expect(report.active).toBe(false);
  expect(writeText).not.toHaveBeenCalled();
});

test("unsupported card measurements stay empty and clipboard refusal permits a gesture retry", async () => {
  const { frame, start, writeText, report } = setup();
  writeText.mockRejectedValueOnce(new Error("gesture"));
  start(() => true);
  for (let i = 0; i <= 300; i++) frame();
  await Promise.resolve();
  expect(report.label()).toBe("Copy ready report");
  expect(start(() => true)).toBe(false);
  expect(writeText).toHaveBeenCalledTimes(2);
  expect(writeText.mock.calls[1]![0]).toBe(writeText.mock.calls[0]![0]);
  expect(JSON.parse(writeText.mock.calls[1]![0]).cardMs).toBeNull();
});
