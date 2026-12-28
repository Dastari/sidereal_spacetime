import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, expect, it, vi } from "vitest";
import { paceSlowLinks } from "./webgl-frame-pace";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function driver() {
  const engine = new NullEngine();
  let now = 0,
    serial = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const requests = new Map<number, FrameRequestCallback>();
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    requests.set(++serial, fn);
    return serial;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => requests.delete(id));
  const gl = {
    TIMEOUT_EXPIRED: 1,
    isContextLost: () => false,
    fenceSync: vi.fn(() => ({})),
    clientWaitSync: vi.fn(() => 1),
    deleteSync: vi.fn(),
  };
  Object.assign(engine, { _gl: gl });
  paceSlowLinks(engine);
  const draw = vi.fn();
  return {
    engine,
    gl,
    draw,
    submit(ms: number) {
      engine.onBeforeShaderCompilationObservable.notifyObservers(engine);
      now += ms;
      engine.onAfterShaderCompilationObservable.notifyObservers(engine);
      engine.onEndFrameObservable.notifyObservers(engine);
      engine.customAnimationFrameRequester!.requestAnimationFrame(draw);
    },
    step(ms = 16) {
      now += ms;
      const next = [...requests.values()];
      requests.clear();
      for (const run of next) run(now);
    },
  };
}

it("paces only after a slow synchronous link and passes the actual frame time", () => {
  const { engine, submit, step, gl, draw } = driver();
  submit(2);
  step();
  expect(gl.fenceSync).not.toHaveBeenCalled();
  expect(draw).toHaveBeenCalledWith(18);
  submit(350);
  step();
  expect(gl.clientWaitSync).toHaveBeenCalledWith(expect.anything(), 0, 0);
  expect(draw).toHaveBeenCalledTimes(1);
  gl.clientWaitSync.mockReturnValue(2);
  step();
  expect(draw).toHaveBeenLastCalledWith(400);
  expect(gl.deleteSync).toHaveBeenCalledOnce();
  step(9500);
  submit(1);
  step(200);
  gl.clientWaitSync.mockReturnValue(1);
  submit(1);
  step(150);
  gl.clientWaitSync.mockReturnValue(2);
  step(200);
  submit(1);
  step();
  expect(gl.fenceSync).toHaveBeenCalledTimes(4);
  step(10_000);
  submit(1);
  step();
  expect(gl.fenceSync).toHaveBeenCalledTimes(4);
  engine.dispose();
});

it("bounds a stuck fence, forgets a lost one and cancels even a requeued poll", () => {
  const { engine, submit, step, gl, draw } = driver();
  submit(300);
  step();
  step(1000);
  expect(draw).toHaveBeenCalledOnce();
  submit(1);
  engine.onContextLostObservable.notifyObservers(engine);
  step();
  expect(gl.clientWaitSync).toHaveBeenCalledOnce();
  expect(draw).toHaveBeenCalledTimes(2);
  submit(1);
  step();
  engine.dispose();
  step(1500);
  expect(draw).toHaveBeenCalledTimes(2);
  expect(gl.deleteSync).toHaveBeenCalledTimes(2);
});

it("leaves a browser with parallel shader compilation on Babylon's native scheduler", () => {
  const engine = new NullEngine();
  Object.assign(engine.getCaps(), {
    parallelShaderCompile: { COMPLETION_STATUS_KHR: 0x91b1 },
  });
  Object.assign(engine, { _gl: { fenceSync: vi.fn() } });
  const before = engine.customAnimationFrameRequester;
  expect(paceSlowLinks(engine)).toBeUndefined();
  expect(engine.customAnimationFrameRequester).toBe(before);
  engine.dispose();
});
