import { expect, it, vi } from "vitest";
import { stageRelease } from "./entry-release";

it("keeps the context lookup out of handover and yields between cleanup steps while walking", () => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("requestIdleCallback", (run: () => void) => setTimeout(run, 1));
  try {
    const log: string[] = [];
    const gl = {
      getExtension: vi.fn(() => ({ loseContext: () => log.push("lost") })),
    };
    const stage = stageRelease(gl as unknown as WebGLRenderingContext);
    expect(gl.getExtension).toHaveBeenCalledWith("WEBGL_lose_context");
    let moving = true;
    stage.release(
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
    expect(log).toEqual(["scene", "engine", "lost"]);
    expect(gl.getExtension).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("immediately releases a cancelled screen even without the optional context extension", () => {
  const scene = vi.fn(),
    engine = vi.fn();
  const stage = stageRelease({
    getExtension: () => null,
  } as unknown as WebGLRenderingContext);
  stage.release(scene, engine);
  expect(scene).toHaveBeenCalledOnce();
  expect(engine).toHaveBeenCalledOnce();
});
