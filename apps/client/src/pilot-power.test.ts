import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  SEAT_ATTEMPTS,
  SEAT_RETRY_MS,
  enterOnFreshPower,
  pressOnFreshPower,
} from "./pilot-power";
const stale = new Error(
  "Ship power state is stale; wait for the next server power tick",
);
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("repeats the same entry request after a pause while the server is behind", async () => {
  const enter = vi.fn().mockRejectedValueOnce(stale).mockResolvedValue("ok");
  const pending = enterOnFreshPower(enter, () => true);
  await vi.advanceTimersByTimeAsync(SEAT_RETRY_MS - 1);
  expect(enter).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(1);
  await expect(pending).resolves.toBe("ok");
  expect(enter).toHaveBeenCalledTimes(2);
});
it("waits as well while a hit has the ship worked out anew", async () => {
  const hit = new Error("SenderError: Ship systems recalculating after damage");
  const order = vi.fn().mockRejectedValueOnce(hit).mockResolvedValue("ok");
  const pending = enterOnFreshPower(order, () => true);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBe("ok");
});
it("stops without power or context, for other errors and after repeated refusals", async () => {
  for (const [error, powered, attempts] of [
    [stale, false, 1],
    [new Error("Denied"), true, 1],
    [new Error("Occupy the control station to pilot"), true, 1],
    [stale, true, SEAT_ATTEMPTS],
  ] as const) {
    const enter = vi.fn().mockRejectedValue(error);
    const refused = expect(
      enterOnFreshPower(enter, () => powered),
    ).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await refused;
    expect(enter).toHaveBeenCalledTimes(attempts);
  }
});
it("does not ask again when the power fails or the window closes during the pause", async () => {
  let powered = true;
  const enter = vi.fn().mockRejectedValue(stale);
  const refused = expect(enterOnFreshPower(enter, () => powered)).rejects.toBe(
    stale,
  );
  await vi.advanceTimersByTimeAsync(SEAT_RETRY_MS / 2);
  powered = false;
  await vi.runAllTimersAsync();
  await refused;
  expect(enter).toHaveBeenCalledOnce();
});
it("asks once more for a press, only when the server was behind", async () => {
  const press = vi.fn().mockRejectedValueOnce(stale).mockResolvedValue("ok");
  const pending = pressOnFreshPower(press);
  await vi.runAllTimersAsync();
  await expect(pending).resolves.toBe("ok");
  for (const [error, times] of [
    [stale, 2],
    [new Error("Denied"), 1],
  ] as const) {
    const refusing = vi.fn().mockRejectedValue(error);
    const refused = expect(pressOnFreshPower(refusing)).rejects.toBe(error);
    await vi.runAllTimersAsync();
    await refused;
    expect(refusing).toHaveBeenCalledTimes(times);
  }
});
