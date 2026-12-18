import { it, expect, vi } from "vitest";
import { enterOnFreshPower } from "./pilot-power";
const stale = new Error(
  "Ship power state is stale; wait for the next server power tick",
);
it("waits for a newer solve before retrying the same entry request", async () => {
  vi.useFakeTimers();
  try {
    let tick = 10n;
    const enter = vi.fn().mockRejectedValueOnce(stale).mockResolvedValue("ok");
    const pending = enterOnFreshPower(enter, () => tick);
    await vi.advanceTimersByTimeAsync(80);
    expect(enter).toHaveBeenCalledOnce();
    tick++;
    await vi.advanceTimersByTimeAsync(20);
    await expect(pending).resolves.toBe("ok");
    expect(enter).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
it("stops for missing context, non-power errors or repeated refusals", async () => {
  for (const [error, valid, attempts] of [
    [stale, false, 1],
    [new Error("Denied"), true, 1],
    [stale, true, 3],
  ] as const) {
    let tick = 0n;
    const enter = vi.fn().mockRejectedValue(error);
    await expect(
      enterOnFreshPower(enter, () => (valid ? ++tick : undefined)),
    ).rejects.toBe(error);
    expect(enter).toHaveBeenCalledTimes(attempts);
  }
});
