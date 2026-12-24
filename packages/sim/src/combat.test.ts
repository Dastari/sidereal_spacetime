import { describe, it, expect } from "vitest";
import {
  AIM_HARD_TIMEOUT_MICROS,
  AIM_TIMEOUT_MICROS,
  AIM_TIMEOUT_STEPS,
  normalizedAim,
  aimIsFresh,
  canReloadWeapon,
  magazineCapacityShots,
  recoveredEnergy,
  remainingShots,
  settledWeaponEnergy,
  validateShot,
  validateWeaponShot,
} from "./combat";
describe("authoritative weapon energy and aim", () => {
  it("normalizes intent and rejects nonfinite angles", () => {
    expect(normalizedAim(5 * Math.PI)).toBeCloseTo(Math.PI);
    expect(() => normalizedAim(NaN)).toThrow();
    expect(() => normalizedAim(Infinity)).toThrow();
  });
  it("expires aim and rejects future timestamps", () => {
    expect(aimIsFresh(true, 1n, 300001n)).toBe(true);
    expect(aimIsFresh(true, 1n, 300002n)).toBe(false);
    expect(aimIsFresh(true, 10n, 9n)).toBe(false);
  });
  it("survives late server steps up to the hard cap, and expires at normal speed (#508)", () => {
    // Normal speed: >300 ms AND >= 6 completed steps -> expired.
    expect(
      aimIsFresh(
        true,
        1_000_000n,
        1_000_000n + AIM_TIMEOUT_MICROS + 1n,
        10,
        10 + AIM_TIMEOUT_STEPS,
      ),
    ).toBe(false);
    // Late server: 500 ms wall clock, only 2 steps completed (< 6) -> still fresh!
    expect(aimIsFresh(true, 1_000_000n, 1_500_000n, 10, 12)).toBe(true);
    // Hard cap: > 1 s always expires even if 0 server steps ran.
    expect(
      aimIsFresh(
        true,
        1_000_000n,
        1_000_000n + AIM_HARD_TIMEOUT_MICROS + 1n,
        10,
        10,
      ),
    ).toBe(false);
  });
  it("recovers only elapsed time beyond delay, never double counts checkpoints, caps offline", () => {
    expect(recoveredEnergy(70, 100, 1_000_000n, 1_000_000n, 2_000_000n)).toBe(
      70,
    );
    expect(recoveredEnergy(70, 100, 1_000_000n, 1_000_000n, 3_000_000n)).toBe(
      76,
    );
    expect(recoveredEnergy(76, 100, 3_000_000n, 1_000_000n, 3_500_000n)).toBe(
      82,
    );
    expect(recoveredEnergy(70, 100, 1n, 1n, 999_000_000n)).toBe(100);
  });
  it("enforces cooldown and energy independently", () => {
    expect(() =>
      validateShot(100, 8, 250, 1_000_000n, 1_249_999n, true),
    ).toThrow("cooling");
    expect(() => validateShot(7, 8, 250, 1n, 2_000_000n, true)).toThrow(
      "energy",
    );
    expect(() =>
      validateShot(8, 8, 250, 1_000_000n, 1_250_000n, true),
    ).not.toThrow();
  });

  it("never passively recovers finite ballistic magazines or finite batteries, while keeping charge recovery", () => {
    // Ballistic magazine stays depleted forever without an explicit refill
    expect(
      settledWeaponEnergy("compact-pistol", 4, 100, 1n, 1n, 999_000_000n),
    ).toBe(4);
    expect(remainingShots(4, 8)).toBe(0);
    expect(remainingShots(100, 8)).toBe(12);
    expect(magazineCapacityShots(100, 8)).toBe(12);
    expect(canReloadWeapon("compact-pistol", 100, 100, 8)).toBe(false);
    expect(canReloadWeapon("compact-pistol", 96, 100, 8)).toBe(false); // still 12/12 whole shots
    expect(canReloadWeapon("compact-pistol", 92, 100, 8)).toBe(true); // 11/12 whole shots
    expect(() =>
      validateWeaponShot("compact-pistol", 4, 8, 250, 1n, 2_000_000n, true),
    ).toThrow(/Magazine empty/);

    // Battery weapon also never passively recovers from thin air
    expect(
      settledWeaponEnergy("beam-rifle", 6, 150, 1n, 1n, 999_000_000n),
    ).toBe(6);
    expect(canReloadWeapon("beam-rifle", 150, 150, 12)).toBe(false);
    expect(canReloadWeapon("beam-rifle", 138, 150, 12)).toBe(true);
    expect(() =>
      validateWeaponShot("beam-rifle", 6, 12, 300, 1n, 2_000_000n, true),
    ).toThrow(/Battery depleted/);

    // Self-recovering charge weapons (baton, grenade) retain passive recovery
    expect(
      settledWeaponEnergy("baton", 50, 100, 1_000_000n, 1_000_000n, 3_500_000n),
    ).toBe(62);
  });
});
