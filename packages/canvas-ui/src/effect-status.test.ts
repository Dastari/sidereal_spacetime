import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { kitFixture } from "./kit/test-fixture";
import { drawEffectStatus, effectLine, effectsNow } from "./effect-status";

let kit: ReturnType<typeof kitFixture>;
beforeEach(() => (kit = kitFixture()));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const burning = {
    effect: "burning",
    startedAt: 1000,
    endsAt: 4000,
  } as const,
  shield = {
    effect: "shield",
    startedAt: 1000,
    endsAt: 6000,
    shieldLeft: 9.2,
  } as const;

it("says what is at work and for how long", () => {
  expect(effectsNow([shield, burning], 2000)).toEqual([burning, shield]);
  expect(effectsNow([shield, burning], 4000)).toEqual([shield]);
  expect(effectsNow(undefined, 0)).toEqual([]);
  expect(effectsNow([{ ...burning, effect: "groundfault" }], 2000)).toEqual([]);
  expect(effectLine(burning, 2500)).toEqual({
    label: "Burning",
    time: "1.5 s",
    share: 0.5,
  });
  expect(effectLine(shield, 1000).label).toBe("Shield 10");
});

it("stacks upward from the readings and keeps moving while something is at work", () => {
  const wake = vi.spyOn(kit.ui, "wake");
  expect(drawEffectStatus(kit.ui, 10, 300, [shield, burning], 2000)).toBe(226);
  expect(wake).toHaveBeenCalled();
  wake.mockClear();
  expect(drawEffectStatus(kit.ui, 10, 300, [burning], 9000)).toBe(300);
  expect(wake).not.toHaveBeenCalled();
});

it("starts another column where it would reach the name of the ship", () => {
  // Room for one plate above the readings.
  expect(drawEffectStatus(kit.ui, 10, 100, [shield, burning], 2000, 60)).toBe(
    63,
  );
});
