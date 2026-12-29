import { afterEach, expect, test, vi } from "vitest";
import { createTurningPointer } from "./turning-pointer";
afterEach(() => vi.useRealTimers());
test("the pointer is away while the view is turned, and a short right click keeps it", () => {
  vi.useFakeTimers();
  const canvas = { style: { cursor: "arrow" }, dataset: {} } as any,
    pointer = createTurningPointer(canvas);
  pointer.press();
  vi.advanceTimersByTime(120);
  pointer.show();
  vi.advanceTimersByTime(1000);
  expect(canvas.style.cursor).toBe("arrow");
  pointer.press();
  vi.advanceTimersByTime(250);
  expect(canvas.style.cursor).toBe("none");
  pointer.hide();
  pointer.show();
  expect(canvas.style.cursor).toBe("arrow");
  expect(canvas.dataset).toEqual({});
});
