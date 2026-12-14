import { describe, expect, it } from "vitest";
import {
  TRACTOR_BEAM_LIMITS,
  evaluateTractorEngage,
  isTractorTargetKind,
  snapPositionToHalfMeterGrid,
  stepTractorPull,
} from "./tractor-beam";

describe("tractor-beam sim helpers", () => {
  it("exposes expected limits and target kinds", () => {
    expect(TRACTOR_BEAM_LIMITS.maxRangeM).toBe(12);
    expect(TRACTOR_BEAM_LIMITS.snapGridM).toBe(0.5);
    expect(TRACTOR_BEAM_LIMITS.maxTargetMassKg).toBeGreaterThanOrEqual(500);
    expect(TRACTOR_BEAM_LIMITS.pullSpeedMps).toBeGreaterThan(0);
    expect(TRACTOR_BEAM_LIMITS.maxAngularAlignRadPerSec).toBeGreaterThan(0);
    expect(TRACTOR_BEAM_LIMITS.energyDrainPerSec).toBeGreaterThan(0);
    expect(isTractorTargetKind("cargo_crate")).toBe(true);
    expect(isTractorTargetKind("ground_item")).toBe(true);
    expect(isTractorTargetKind("salvage_container")).toBe(true);
    expect(isTractorTargetKind("ship_hull")).toBe(false);
  });

  it("evaluates engagement range, mass caps, and finite coordinate validation", () => {
    const ok = evaluateTractorEngage(
      { x: 0, y: 0, z: 0 },
      { x: 3, y: 4, z: 0 },
      120,
    );
    expect(ok).toEqual({ ok: true, distanceM: 5 });

    const edge = evaluateTractorEngage(
      { x: 0, y: 0 },
      { x: TRACTOR_BEAM_LIMITS.maxRangeM, y: 0 },
      TRACTOR_BEAM_LIMITS.maxTargetMassKg,
    );
    expect(edge.ok).toBe(true);

    const tooFar = evaluateTractorEngage(
      { x: 0, y: 0 },
      { x: TRACTOR_BEAM_LIMITS.maxRangeM + 0.1, y: 0 },
      50,
    );
    expect(tooFar.ok).toBe(false);
    expect(tooFar.reason).toBe("out_of_range");

    const tooHeavy = evaluateTractorEngage(
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      TRACTOR_BEAM_LIMITS.maxTargetMassKg + 1,
    );
    expect(tooHeavy.ok).toBe(false);
    expect(tooHeavy.reason).toBe("mass_exceeded");

    const negMass = evaluateTractorEngage({ x: 0, y: 0 }, { x: 1, y: 0 }, -5);
    expect(negMass.ok).toBe(false);
    expect(negMass.reason).toBe("invalid_mass");

    const nanCoords = evaluateTractorEngage(
      { x: Number.NaN, y: 0 },
      { x: 1, y: 0 },
      10,
    );
    expect(nanCoords.ok).toBe(false);
    expect(nanCoords.reason).toBe("invalid_coordinates");
  });

  it("steps spring-damped pull deterministically with speed clamping and convergence", () => {
    let pos = { x: 10, y: 0, z: 0 };
    let vel = { x: 0, y: 0, z: 0 };
    const hold = { x: 2, y: 3, z: 1 };

    let maxSpeed = 0;
    let settled = false;
    for (let i = 0; i < 160; i++) {
      const next = stepTractorPull(pos, vel, hold, 0.05);
      const speed = Math.hypot(next.vel.x, next.vel.y, next.vel.z);
      maxSpeed = Math.max(maxSpeed, speed);
      expect(speed).toBeLessThanOrEqual(
        TRACTOR_BEAM_LIMITS.pullSpeedMps + 1e-6,
      );
      pos = next.pos;
      vel = next.vel;
      if (next.settled) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(maxSpeed).toBeGreaterThan(0);
    expect(pos).toEqual(hold);
    expect(vel).toEqual({ x: 0, y: 0, z: 0 });

    // Non-positive or non-finite dt leaves state intact without producing NaN.
    const zeroDt = stepTractorPull(
      { x: 1, y: 2, z: 3 },
      { x: 0, y: 0, z: 0 },
      { x: 4, y: 5, z: 6 },
      0,
    );
    expect(zeroDt.pos).toEqual({ x: 1, y: 2, z: 3 });

    expect(() =>
      stepTractorPull(
        { x: Number.POSITIVE_INFINITY, y: 0, z: 0 },
        { x: 0, y: 0, z: 0 },
        hold,
        0.05,
      ),
    ).toThrow(/finite/i);
  });

  it("snaps coordinates to 0.5 m grid and canonicalizes quarter turns 0..3", () => {
    expect(snapPositionToHalfMeterGrid(1.24, -0.26, 5)).toEqual({
      x: 1,
      y: -0.5,
      position: [1, -0.5],
      rotationQuarterTurns: 1,
    });
    expect(snapPositionToHalfMeterGrid(1.26, -0.1, -1)).toEqual({
      x: 1.5,
      y: 0,
      position: [1.5, 0],
      rotationQuarterTurns: 3,
    });
    expect(Object.is(snapPositionToHalfMeterGrid(-0.01, -0.01, 0).x, 0)).toBe(
      true,
    );
    expect(() => snapPositionToHalfMeterGrid(Number.NaN, 1, 0)).toThrow(
      /finite/i,
    );
  });
});
