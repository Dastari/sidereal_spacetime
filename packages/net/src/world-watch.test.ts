import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createWorldWatch, WORLD_STUCK_MS } from "./world-watch";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("reports a connection whose world never arrives, and only that one", () => {
  let ready = false;
  const onStuck = vi.fn();
  const watch = createWorldWatch({ ready: () => ready, onStuck });
  watch.start();
  vi.advanceTimersByTime(WORLD_STUCK_MS - 1);
  ready = true;
  vi.advanceTimersByTime(10);
  expect(onStuck).not.toHaveBeenCalled();
  ready = false;
  watch.start();
  watch.stop();
  vi.advanceTimersByTime(WORLD_STUCK_MS);
  expect(onStuck).not.toHaveBeenCalled();
  watch.start();
  vi.advanceTimersByTime(WORLD_STUCK_MS);
  expect(onStuck).toHaveBeenCalledOnce();
});
