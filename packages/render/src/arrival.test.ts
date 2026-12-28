import { expect, test, vi } from "vitest";
import { arrivalWork, type ArrivalScene } from "./arrival";
test("one deadline rotates large jobs and sends one hint only for a complete crossing", () => {
  let at = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => at);
  try {
    const work = arrivalWork(),
      signal = vi.fn();
    const first = {
      startMicros: 1n,
      complete: false,
      mode: "gate",
    } as ArrivalScene;
    const scene = { ...first, complete: true };
    const order: number[] = [];
    const jobs = [0, 1].map((i) => (until: number) => {
      expect(until - at).toBe(2.5);
      at = until;
      order.push(i);
      return true;
    });
    work(first, jobs, signal);
    work(first, jobs, signal);
    work(scene, jobs, signal);
    expect(signal).not.toHaveBeenCalled();
    work(scene, jobs, signal);
    work(scene, jobs, signal);
    expect(order).toEqual([0, 1, 0, 1, 0]);
    expect(signal).toHaveBeenCalledExactlyOnceWith(1n);
    work(undefined, []);
    const cruise = { ...scene, mode: "cruise", startMicros: 2n };
    work(cruise, jobs, signal);
    work(cruise, jobs, signal);
    expect(signal).toHaveBeenCalledTimes(1);
  } finally {
    clock.mockRestore();
  }
});
