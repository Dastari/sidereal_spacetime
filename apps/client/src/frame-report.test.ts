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

test("jump recording ignores another ship, spans the flight and ends five seconds after exit", async () => {
  const { NullEngine } = await import("@babylonjs/core/Engines/nullEngine");
  const { Scene } = await import("@babylonjs/core/scene");
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const { report, writeText } = setup();
  const gate = { activeShipId: "other", phase: "charging", name: "excluded" };
  const connection = {
    db: {
      ownCharacters: { iter: () => [{ id: "excluded", shipId: "aboard" }] },
      visibleTransitGates: { iter: () => [gate] },
      visibleShipJumpDrives: { shipId: { find: () => undefined } },
      ownSupercruise: { iter: () => [] },
    },
  } as unknown as DbConnection;
  try {
    expect(report.start(scene, connection, () => true, true)).toBe(true);
    const tick = (at: number) => frameWork.get(scene)?.(at, 5, 2, 2);
    tick(0);
    tick(2000);
    gate.activeShipId = "aboard";
    tick(2100);
    gate.phase = "transit";
    tick(12000);
    gate.phase = "exit";
    tick(15000);
    gate.phase = "cooldown";
    tick(19999);
    expect(writeText).not.toHaveBeenCalled();
    tick(20000);
    const reportJson = writeText.mock.calls[0]![0];
    expect(reportJson).not.toContain("excluded");
    expect(JSON.parse(reportJson)).toMatchObject({
      frames: 5,
      jump: [
        { phase: "gate-charging", atMs: 100 },
        { phase: "gate-transit" },
        { phase: "gate-exit" },
        { phase: "after" },
        { phase: "after", atMs: 18000 },
      ],
    });
    expect(frameWork.has(scene)).toBe(false);
  } finally {
    report.reset();
    engine.dispose();
  }
}, 30000);

test("ending the admin report keeps a concurrent F3 recording attached and vice versa", () => {
  const { report, start } = setup();
  const capture = vi.fn();
  const observe = report.observe({ db: {} } as DbConnection);
  const stop = observe(capture);
  start(() => true);
  report.reset();
  report.app(3);
  expect(capture).toHaveBeenCalledWith({ gapAppMs: 3 });
  start(() => true);
  stop();
  expect(report.active).toBe(true);
  report.app(4);
  expect(capture).toHaveBeenCalledOnce();
  report.reset();
  expect(report.active).toBe(false);
});
