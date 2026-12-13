import { describe, expect, it } from "vitest";
import {
  VOXEL_COORD_LIMIT,
  VOXEL_LATTICE_PER_METRE,
  VOXEL_MAX_CELLS_PER_HIT,
  VOXEL_SIZE_M,
  VOXEL_Z_MAX,
  VOXEL_Z_MIN,
  applyVoxelDamageDelta,
  assertValidVoxelCoord,
  clampVoxelIntegrity,
  computeVoxelDamageCells,
  computeVoxelRepair,
  isVoxelBreached,
  metresToVoxel,
  parseVoxelCellKey,
  shipVoxelDamageId,
  voxelCellKey,
  voxelRepairDistanceM,
  voxelToMetresCenter,
} from "./ship-voxel-damage";

describe("ship-voxel-damage 1/16 m lattice rules (#188)", () => {
  it("formats, parses and validates bounded 1/16 m ship-lattice coordinates", () => {
    expect(VOXEL_LATTICE_PER_METRE).toBe(16);
    expect(VOXEL_SIZE_M).toBe(0.0625);

    const coord = { deckIndex: 2, vx: -16, vy: 32, vz: 44 };
    const key = voxelCellKey(coord);
    expect(key).toBe("2:-16:32:44");
    expect(parseVoxelCellKey(key)).toEqual(coord);
    expect(shipVoxelDamageId("ship-1", coord)).toBe("ship-1:2:-16:32:44");

    expect(metresToVoxel(1.0)).toBe(16);
    expect(metresToVoxel(-0.0625)).toBe(-1);
    expect(voxelToMetresCenter({ vx: 16, vy: 0, vz: 32 })).toEqual([
      1.03125, 0.03125, 2.03125,
    ]);

    expect(() =>
      assertValidVoxelCoord({ deckIndex: -1, vx: 0, vy: 0, vz: 0 }),
    ).toThrow(/deckIndex/);
    expect(() =>
      assertValidVoxelCoord({ deckIndex: 8, vx: 0, vy: 0, vz: 0 }),
    ).toThrow(/deckIndex/);
    expect(() =>
      assertValidVoxelCoord({
        deckIndex: 0,
        vx: VOXEL_COORD_LIMIT + 1,
        vy: 0,
        vz: 0,
      }),
    ).toThrow(/vx/);
    expect(() =>
      assertValidVoxelCoord({
        deckIndex: 0,
        vx: 0,
        vy: 0,
        vz: VOXEL_Z_MIN - 1,
      }),
    ).toThrow(/vz/);
    expect(() =>
      assertValidVoxelCoord({
        deckIndex: 0,
        vx: 0,
        vy: 0,
        vz: VOXEL_Z_MAX + 1,
      }),
    ).toThrow(/vz/);
    expect(() => parseVoxelCellKey("bad-key")).toThrow(/Malformed/);
  });

  it("computes deterministic radial breach cells with falloff and caps per hit", () => {
    const impact = {
      deckIndex: 0,
      x: 1.0,
      y: -0.5,
      z: 0.5,
      radiusM: 0.25,
      damage: 0.8,
    };
    const a = computeVoxelDamageCells(impact);
    const b = computeVoxelDamageCells(impact);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(1);
    expect(a.length).toBeLessThanOrEqual(VOXEL_MAX_CELLS_PER_HIT);
    // Closest cell has the highest delta and cells are non-decreasing in distance.
    for (let i = 1; i < a.length; i++) {
      expect(a[i].distanceM).toBeGreaterThanOrEqual(a[i - 1].distanceM);
    }
    expect(a[0].delta).toBeGreaterThan(a[a.length - 1].delta);

    // Large radius blast is deterministically capped at VOXEL_MAX_CELLS_PER_HIT.
    const big = computeVoxelDamageCells({
      deckIndex: 0,
      x: 0,
      y: 0,
      z: 1,
      radiusM: 2.0,
      damage: 1.0,
    });
    expect(big).toHaveLength(VOXEL_MAX_CELLS_PER_HIT);

    // Custom smaller cap works cleanly.
    const capped = computeVoxelDamageCells({
      deckIndex: 0,
      x: 0,
      y: 0,
      z: 1,
      radiusM: 1.0,
      damage: 1.0,
      maxCells: 12,
    });
    expect(capped).toHaveLength(12);

    // Invalid inputs throw.
    expect(() => computeVoxelDamageCells({ ...impact, x: Number.NaN })).toThrow(
      /finite/,
    );
    expect(() => computeVoxelDamageCells({ ...impact, radiusM: 0 })).toThrow(
      /radius/,
    );
    expect(() => computeVoxelDamageCells({ ...impact, radiusM: 10 })).toThrow(
      /radius/,
    );
    expect(() => computeVoxelDamageCells({ ...impact, damage: 1.5 })).toThrow(
      /damage/,
    );
  });

  it("clamps integrity, detects breaches and computes repair deltas cleanly", () => {
    expect(clampVoxelIntegrity(-0.5)).toBe(0);
    expect(clampVoxelIntegrity(1.5)).toBe(1);
    expect(isVoxelBreached(0)).toBe(true);
    expect(isVoxelBreached(0.01)).toBe(false);

    const damaged = applyVoxelDamageDelta(1.0, 0.65);
    expect(damaged).toBe(0.35);
    expect(applyVoxelDamageDelta(damaged, 0.5)).toBe(0);

    const partialRepair = computeVoxelRepair(0.35, 0.4);
    expect(partialRepair).toEqual({
      previousIntegrity: 0.35,
      nextIntegrity: 0.75,
      appliedDelta: 0.4,
      restoredIntact: false,
    });

    const fullRepair = computeVoxelRepair(0.75, 0.5);
    expect(fullRepair).toEqual({
      previousIntegrity: 0.75,
      nextIntegrity: 1,
      appliedDelta: 0.25,
      restoredIntact: true,
    });

    expect(() => computeVoxelRepair(1.0, 0.2)).toThrow(/already intact/);
    expect(() => computeVoxelRepair(0.5, 0)).toThrow(/Repair amount/);
    expect(() => computeVoxelRepair(0.5, 1.5)).toThrow(/Repair amount/);
  });

  it("computes 2D and 3D repair distances accurately", () => {
    const coord = { vx: 32, vy: 0, vz: 16 }; // centre = (2.03125, 0.03125, 1.03125)
    expect(voxelRepairDistanceM(2.03125, 0.03125, coord)).toBeCloseTo(0, 6);
    expect(voxelRepairDistanceM(0, 0, coord)).toBeCloseTo(
      Math.hypot(2.03125, 0.03125),
      6,
    );
    expect(voxelRepairDistanceM(2.03125, 0.03125, coord, 4.03125)).toBeCloseTo(
      3.0,
      6,
    );
  });
});
