import { describe, expect, test } from "vitest";
import {
  DOCKING_LIMITS,
  computeDockedPoseB,
  evaluateDockingAlignment,
  undockSeparationDeltas,
  worldCollarPose,
  type DockingShipState,
} from "./eva-docking";

const starboardCollar = {
  id: "airlock-starboard",
  airlock: true,
  outside: [5, 0] as [number, number],
  normal: [1, 0] as [number, number],
};

const portCollar = {
  id: "airlock-port",
  airlock: true,
  outside: [-5, 0] as [number, number],
  normal: [-1, 0] as [number, number],
};

function ship(overrides: Partial<DockingShipState> = {}): DockingShipState {
  return {
    shipId: "ship-a",
    systemId: "sys-sol",
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    heading: 0,
    omega: 0,
    ...overrides,
  };
}

describe("eva-docking pure alignment & rigid coupling", () => {
  test("accepts aligned opposing airlock collars and computes exact rigid mated pose", () => {
    const a = ship({ shipId: "ship-a", x: 0, y: 0, heading: 0, vx: 2, vy: 1 });
    // Ship A's starboard collar is at (5, 0) pointing (+1, 0).
    // Ship B's port collar is at (-5, 0) pointing (-1, 0); at x=11.2, collar B is at (6.2, 0), 1.2 m away.
    const b = ship({
      shipId: "ship-b",
      x: 11.2,
      y: 0.2,
      heading: 0.05,
      vx: 2.3,
      vy: 1.1,
    });
    const res = evaluateDockingAlignment(a, starboardCollar, b, portCollar);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.distanceM).toBeCloseTo(Math.hypot(1.2, 0.2), 1);
    expect(res.opposingDot).toBeLessThan(DOCKING_LIMITS.minOpposingDot);
    expect(res.coupledB.heading).toBeCloseTo(0, 6);
    expect(res.coupledB.x).toBeCloseTo(10 + DOCKING_LIMITS.collarStandOffM, 6);
    expect(res.coupledB.y).toBeCloseTo(0, 6);
    expect(res.coupledB.vx).toBeCloseTo(2, 6);
    expect(res.coupledB.vy).toBeCloseTo(1, 6);
  });

  test("rejects self-docking, cross-system, non-airlock doors, excess distance, lateral misalignment, wrong facing, high speed and spin", () => {
    const a = ship({ shipId: "ship-a" });
    expect(
      evaluateDockingAlignment(a, starboardCollar, a, portCollar),
    ).toMatchObject({ ok: false, code: "same_ship" });

    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", systemId: "sys-other", x: 10.5 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "different_system" });

    expect(
      evaluateDockingAlignment(
        a,
        { ...starboardCollar, airlock: false },
        ship({ shipId: "ship-b", x: 10.5 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "not_airlock" });

    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", x: 20 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "too_far" });

    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", x: 10.5, y: 2.5 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "lateral_misaligned" });

    // Perpendicular normal (port collar rotated +90° points along -Y while sitting 1 m from collar A):
    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", x: 6, y: 5, heading: Math.PI / 2 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "normal_misaligned" });

    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", x: 10.5, vx: 3.0 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "speed_too_high" });

    expect(
      evaluateDockingAlignment(
        a,
        starboardCollar,
        ship({ shipId: "ship-b", x: 10.5, omega: 0.5 }),
        portCollar,
      ),
    ).toMatchObject({ ok: false, code: "spin_too_high" });
  });

  test("computeDockedPoseB preserves collar mating and rigid angular velocity under arbitrary ship A rotation", () => {
    const a = ship({
      shipId: "ship-a",
      x: 100,
      y: -50,
      vx: 5,
      vy: -3,
      heading: Math.PI / 3,
      omega: 0.1,
    });
    const coupledB = computeDockedPoseB(a, starboardCollar, starboardCollar);
    const collarA = worldCollarPose(a, starboardCollar);
    const collarB = worldCollarPose(coupledB, starboardCollar);
    expect(collarA.nx * collarB.nx + collarA.ny * collarB.ny).toBeCloseTo(
      -1,
      6,
    );
    expect(
      Math.hypot(collarB.x - collarA.x, collarB.y - collarA.y),
    ).toBeCloseTo(DOCKING_LIMITS.collarStandOffM, 6);
    expect(coupledB.omega).toBeCloseTo(a.omega, 6);

    const deltas = undockSeparationDeltas(a, starboardCollar, 0.5);
    expect(Math.hypot(deltas.deltaA[0], deltas.deltaA[1])).toBeCloseTo(0.5, 6);
    expect(deltas.deltaA[0] + deltas.deltaB[0]).toBeCloseTo(0, 6);
    expect(deltas.deltaA[1] + deltas.deltaB[1]).toBeCloseTo(0, 6);
  });
});
