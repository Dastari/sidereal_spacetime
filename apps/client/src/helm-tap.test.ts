import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHelmTap, TAP_MS } from "./helm-tap";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
const helm = () => {
  const fire = vi.fn(),
    select = vi.fn();
  return { fire, select, tap: createHelmTap(fire, select) };
};

it("selects with a short press and fires with a long one", () => {
  const { fire, select, tap } = helm();
  tap.down("space:ship:a", false, 0);
  tap.up();
  vi.advanceTimersByTime(1000);
  expect(select).toHaveBeenCalledWith("space:ship:a");
  expect(fire).not.toHaveBeenCalled();
  tap.down("space:ship:a", false, 2000);
  vi.advanceTimersByTime(TAP_MS);
  tap.up();
  expect(fire).toHaveBeenCalledOnce();
  expect(select).toHaveBeenCalledOnce();
});

it("fires at once into empty space, near an enemy and while the guns are warm", () => {
  const { fire, select, tap } = helm();
  tap.down(undefined, false, 0);
  expect(fire).toHaveBeenCalledTimes(1);
  tap.down("space:ship:a", false, 5000);
  expect(fire).toHaveBeenCalledTimes(2);
  tap.down("space:ship:a", true, 60_000);
  expect(fire).toHaveBeenCalledTimes(3);
  tap.up();
  expect(select).not.toHaveBeenCalled();
});

it("does neither when the press is taken away", () => {
  const { fire, select, tap } = helm();
  tap.down("space:ship:a", false, 0);
  tap.cancel();
  tap.up();
  vi.advanceTimersByTime(1000);
  expect(fire).not.toHaveBeenCalled();
  expect(select).not.toHaveBeenCalled();
});
