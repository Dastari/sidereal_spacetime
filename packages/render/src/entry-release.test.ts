import { expect, it, vi } from "vitest";
import { releaseStage } from "./entry-release";

it("keeps the context lookup out of handover and yields between cleanup steps while walking", () => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 1));
  try {
    const log: string[] = [];
    const gl = {
      getExtension: vi.fn(() => ({ loseContext: () => log.push("lost") })),
    };
    let moving = true;
    releaseStage(
      gl as unknown as WebGLRenderingContext,
      () => log.push("scene"),
      () => log.push("engine"),
      () => moving,
    );
    vi.advanceTimersByTime(500);
    expect(log).toEqual([]);
    moving = false;
    vi.advanceTimersToNextTimer();
    vi.advanceTimersToNextTimer();
    expect(log).toEqual(["scene"]);
    moving = true;
    vi.advanceTimersByTime(500);
    expect(log).toEqual(["scene"]);
    moving = false;
    vi.runAllTimers();
    expect(log).toEqual(["scene", "engine"]);
    expect(gl.getExtension).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("immediately releases a cancelled screen even without the optional context extension", () => {
  const scene = vi.fn(),
    engine = vi.fn();
  releaseStage(
    {
      getExtension: () => null,
    } as unknown as WebGLRenderingContext,
    scene,
    engine,
  );
  expect(scene).toHaveBeenCalledOnce();
  expect(engine).toHaveBeenCalledOnce();
});
