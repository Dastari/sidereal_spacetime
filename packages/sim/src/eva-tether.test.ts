import { describe, expect, test } from "vitest";
import {
  EVA_TETHER_LIMITS,
  normalizeTetherConfig,
  stepEvaTetherConstraint,
} from "./eva-tether";

describe("eva-tether pure physics & constraints", () => {
  test("validates tether configuration limits", () => {
    expect(normalizeTetherConfig({})).toEqual({
      maxLengthM: EVA_TETHER_LIMITS.defaultLengthM,
      reelSpeedMs: EVA_TETHER_LIMITS.defaultReelSpeedMs,
      mode: "tow",
    });
    expect(() => normalizeTetherConfig({ maxLengthM: 0.5 })).toThrow();
    expect(() => normalizeTetherConfig({ maxLengthM: 100 })).toThrow();
    expect(() => normalizeTetherConfig({ reelSpeedMs: 10 })).toThrow();
  });

  test("towing enforces hard cable length clamp and conserves linear momentum between two EVA bodies", () => {
    const source = { x: 0, y: 0, vx: 0, vy: 0, massKg: 100 };
    const target = { x: 12, y: 0, vx: 4, vy: 0, massKg: 100 };
    const beforeMomentumX =
      source.massKg * source.vx + target.massKg * target.vx;

    const res = stepEvaTetherConstraint(
      source,
      target,
      { maxLengthM: 10, reelSpeedMs: 1.5, mode: "tow" },
      0.05,
    );
    expect(res.broken).toBe(false);
    if (res.broken) return;
    expect(res.taut).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.distanceM).toBeCloseTo(10, 6);
    const afterMomentumX =
      source.massKg * res.source.vx + target.massKg * res.target.vx;
    expect(afterMomentumX).toBeCloseTo(beforeMomentumX, 6);
    // Relative outward radial velocity eliminated:
    expect(res.target.vx - res.source.vx).toBeCloseTo(0, 6);
  });

  test("reel_in draws a tethered zero-propellant EVA body toward the rescuer without overshooting minLengthM", () => {
    const source = { x: 0, y: 0, vx: 0, vy: 0, massKg: 120 };
    const target = { x: 8, y: 0, vx: 0, vy: 0, massKg: 80 };
    const res = stepEvaTetherConstraint(
      source,
      target,
      { maxLengthM: 20, reelSpeedMs: 2.0, mode: "reel_in" },
      0.05,
    );
    expect(res.broken).toBe(false);
    if (res.broken) return;
    expect(res.changed).toBe(true);
    expect(res.distanceM).toBeLessThan(8);
    expect(res.target.vx).toBeLessThan(0);
    expect(res.source.vx).toBeGreaterThan(0);
    // Ship anchor (infinite mass) moves only the EVA rescuer:
    const anchor = {
      x: 10,
      y: 0,
      vx: 0,
      vy: 0,
      massKg: Number.POSITIVE_INFINITY,
    };
    const shipRes = stepEvaTetherConstraint(
      source,
      anchor,
      { maxLengthM: 20, reelSpeedMs: 2.0, mode: "reel_in" },
      0.05,
    );
    expect(shipRes.broken).toBe(false);
    if (shipRes.broken) return;
    expect(shipRes.target.x).toBe(10);
    expect(shipRes.source.x).toBeGreaterThan(0);
  });

  test("snaps cleanly under excessive stretch or relative velocity", () => {
    const overstretched = stepEvaTetherConstraint(
      { x: 0, y: 0, vx: 0, vy: 0, massKg: 100 },
      { x: 35, y: 0, vx: 0, vy: 0, massKg: 100 },
      { maxLengthM: 20, reelSpeedMs: 1.5, mode: "tow" },
      0.05,
    );
    expect(overstretched.broken).toBe(true);

    const fastSnap = stepEvaTetherConstraint(
      { x: 0, y: 0, vx: 0, vy: 0, massKg: 100 },
      { x: 5, y: 0, vx: 25, vy: 0, massKg: 100 },
      { maxLengthM: 20, reelSpeedMs: 1.5, mode: "tow" },
      0.05,
    );
    expect(fastSnap.broken).toBe(true);
  });
});
