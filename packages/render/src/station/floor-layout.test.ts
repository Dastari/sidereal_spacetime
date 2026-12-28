import { expect, it, vi } from "vitest";
import { scheduleFloorLayout } from "./floor-layout";

it("keeps a slow floor layout out of the render task and stops when the visit ends", () => {
  vi.useFakeTimers();
  try {
    let steps = 0;
    vi.spyOn(performance, "now").mockImplementation(() => steps * 4);
    function* work() {
      while (steps < 4) {
        steps++;
        yield;
      }
    }
    const ready = vi.fn(),
      failed = vi.fn();
    const cancel = scheduleFloorLayout(work(), ready, failed);
    expect(steps).toBe(0);
    vi.advanceTimersToNextTimer();
    expect(steps).toBe(1);
    cancel();
    vi.runAllTimers();
    expect(steps).toBe(1);
    expect(ready).not.toHaveBeenCalled();
    scheduleFloorLayout(work(), ready, failed);
    vi.runAllTimers();
    expect(steps).toBe(4);
    expect(ready).toHaveBeenCalledOnce();
    expect(failed).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
