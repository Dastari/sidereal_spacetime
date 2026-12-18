import { describe, expect, it, vi } from "vitest";
import { createEvaSuitInput } from "./eva-suit-input";

const sample = { mode: "hold", facing: Math.PI, facingActive: true };
describe("EVA control sampling", () => {
  it("throttles heading changes, handles wraparound and stops facing immediately", async () => {
    const controls = createEvaSuitInput(),
      send = vi.fn(async () => {}),
      report = vi.fn();
    await controls.offer(sample, 0, send, report);
    await controls.offer({ ...sample, facing: 1 }, 80, send, report);
    await controls.offer(
      { ...sample, facing: -Math.PI + 0.01 },
      100,
      send,
      report,
    );
    expect(send).toHaveBeenCalledTimes(1);
    await controls.offer({ ...sample, facing: 1 }, 101, send, report);
    await controls.offer({ ...sample, facingActive: false }, 110, send, report);
    await controls.offer(
      { ...sample, facingActive: false, facing: 2 },
      500,
      send,
      report,
    );
    expect(send).toHaveBeenCalledTimes(3);
    expect(report).not.toHaveBeenCalled();
  });
  it("coalesces while waiting and honors a second toggle ahead of projection", async () => {
    const controls = createEvaSuitInput(),
      report = vi.fn();
    let finish!: () => void;
    const wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const send = vi.fn(() => wait);
    controls.toggle("hold");
    const first = controls.offer(
      { ...sample, mode: controls.mode("hold") },
      0,
      send,
      report,
    );
    controls.toggle("hold");
    await controls.offer(sample, 10, send, report);
    expect(send).toHaveBeenCalledTimes(1);
    finish();
    await first;
    expect(controls.mode("hold")).toBe("hold");
    expect(controls.mode("free")).toBe("hold");
    await controls.offer(sample, 20, send, report);
    expect(send).toHaveBeenCalledTimes(2);
    expect(controls.mode("hold")).toBe("hold");
    expect(controls.mode("free")).toBe("free");
  });
  it("surfaces a rejection once, rolls back and limits retries", async () => {
    const controls = createEvaSuitInput(),
      report = vi.fn();
    const send = vi.fn(async () => {
      throw new Error("SenderError: suit unavailable");
    });
    controls.toggle("hold");
    await controls.offer(
      { ...sample, mode: controls.mode("hold") },
      0,
      send,
      report,
    );
    expect(controls.mode("hold")).toBe("hold");
    await controls.offer(sample, 990, send, report);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith("EVA controls · suit unavailable");
    await controls.offer(sample, 1000, send, report);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("ignores a late failure after returning aboard or changing character", async () => {
    const controls = createEvaSuitInput(),
      report = vi.fn();
    let fail!: (reason: Error) => void;
    const wait = new Promise<void>((_, reject) => {
      fail = reject;
    });
    const first = controls.offer(sample, 0, () => wait, report);
    controls.reset();
    const send = vi.fn(async () => {});
    await controls.offer(sample, 10, send, report);
    fail(new Error("old"));
    await first;
    await controls.offer(sample, 180, send, report);
    expect(send).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });
});
