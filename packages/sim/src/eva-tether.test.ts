import { describe, expect, test } from "vitest";
import { shipToWorld, type EvaShipModel } from "./eva";
import {
  EVA_TETHER_LIMITS,
  evaluateShipTetherRange,
  normalizeTetherConfig,
  resolveShipTetherAnchor,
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

  test("resolves closest authoritative hull or entry anchor inside/outside 12 m and for rotated ships (#264)", () => {
    const hullModel: Pick<EvaShipModel, "hull" | "entries" | "radiusM"> = {
      radiusM: 8.14,
      entries: [
        {
          id: "airlock",
          componentId: "airlock",
          airlock: true,
          hatch: [3.5, 0],
          normal: [1, 0],
          along: [0, 1],
          inside: [2.7, 0],
          outside: [4.5, 0],
          room: "airlock",
        },
      ],
      hull: [
        {
          id: "hull",
          roofM: 3,
          outline: {
            outer: [
              [-3.5, -6],
              [3.5, -6],
              [3.5, 6],
              [-3.5, 6],
            ],
            holes: [],
          },
        },
      ],
    };

    const unrotated = { x: 0, y: 0, heading: 0 };
    // Inside old 12 m radius near starboard hatch: must land on hull line, never at body XY.
    const nearHatch = resolveShipTetherAnchor(
      unrotated,
      [4.2721, -0.3434],
      hullModel,
    );
    expect(nearHatch.source).toBe("hull");
    expect(nearHatch.anchorLocalX).toBeCloseTo(3.5, 6);
    expect(nearHatch.anchorLocalY).toBeCloseTo(-0.3434, 6);
    expect(nearHatch.distanceM).toBeCloseTo(0.7721, 4);

    // Straight outside entry hatch and beyond 12 m from ship origin (15 m from origin, 11.5 m from hatch).
    const beyond12 = evaluateShipTetherRange(unrotated, [15, 0], hullModel, 12);
    expect(beyond12.source).toBe("entry");
    expect(beyond12.anchorLocalX).toBeCloseTo(3.5, 6);
    expect(beyond12.anchorLocalY).toBeCloseTo(0, 6);
    expect(beyond12.distanceM).toBeCloseTo(11.5, 6);
    expect(beyond12.inRange).toBe(true);
    expect(
      evaluateShipTetherRange(unrotated, [15, 0], hullModel, 10).inRange,
    ).toBe(false);

    // Rotated & translated ship: same ship-local anchor and distance preserved.
    const rotated = { x: 120, y: -45, heading: Math.PI / 3 };
    const bodyWorld = shipToWorld(
      { ...rotated, vx: 0, vy: 0, omega: 0 },
      [4.2721, -0.3434],
    );
    const rotResolved = resolveShipTetherAnchor(rotated, bodyWorld, hullModel);
    expect(rotResolved.anchorLocalX).toBeCloseTo(3.5, 6);
    expect(rotResolved.anchorLocalY).toBeCloseTo(-0.3434, 6);
    expect(rotResolved.distanceM).toBeCloseTo(0.7721, 4);

    // Large hull (> 20 m radius): in range when close to hull even if origin is far away.
    const largeHull: Pick<EvaShipModel, "hull" | "entries" | "radiusM"> = {
      radiusM: 40,
      entries: [],
      hull: [
        {
          id: "barge",
          roofM: 4,
          outline: {
            outer: [
              [-10, -40],
              [10, -40],
              [10, 40],
              [-10, 40],
            ],
            holes: [],
          },
        },
      ],
    };
    const nearBow = evaluateShipTetherRange(unrotated, [0, 45], largeHull, 10);
    expect(nearBow.anchorLocalX).toBeCloseTo(0, 6);
    expect(nearBow.anchorLocalY).toBeCloseTo(40, 6);
    expect(nearBow.distanceM).toBeCloseTo(5, 6);
    expect(nearBow.inRange).toBe(true);

    // Fallback with no model never echoes the floating body coordinate inside the radius.
    const fallback = resolveShipTetherAnchor(
      unrotated,
      [4.2721, -0.3434],
      null,
    );
    expect(fallback.source).toBe("fallback");
    expect(fallback.anchorLocalX).toBe(0);
    expect(fallback.anchorLocalY).toBe(0);
  });
});
