import { it, expect, vi } from "vitest";
import { lockerSound, lineSound } from "./fitting-audio";
it("hears only disclosed locker fixtures, including a second rack in one room", () => {
  const play = vi.fn();
  for (const id of [
    undefined,
    "cargo.standard.medium",
    "s:d:hold/cargo.standard.medium",
    "s:d:store/cabin.locker.gun#1",
    "s:d:air/cabin.locker.suit",
    "s:d:hold/shipyard.equipment.wall-locker",
  ])
    lockerSound(play, id);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "breaker",
    "item-titanium",
    "equip",
    "breaker",
    "breaker",
    "item-composite",
  ]);
});
it("releases the catch first only when stripping a line", () => {
  const play = vi.fn();
  lineSound(play, false);
  lineSound(play, true);
  expect(play.mock.calls.map((c) => c[0])).toEqual([
    "feed",
    "breaker",
    "breaker",
    "feed",
  ]);
});
