import { describe, expect, it } from "vitest";
import {
  COMPARTMENT_PRESSURE,
  connectedUnsealedRooms,
  isBreathablePressure,
  stepCompartmentNetwork,
  stepCompartmentPressure,
  vacuumExposureSeverity,
} from "./compartment-pressure";

describe("compartment pressure atmosphere model", () => {
  it("depressurizes smoothly when vented or unsealed and clamps cleanly at 0 kPa", () => {
    const after1s = stepCompartmentPressure(
      COMPARTMENT_PRESSURE.nominalKpa,
      true,
      true,
      1,
    );
    expect(after1s).toBeCloseTo(
      COMPARTMENT_PRESSURE.nominalKpa -
        COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec,
      5,
    );
    expect(isBreathablePressure(after1s)).toBe(true);

    // Unsealed (open exterior door) also depressurizes even if vent switch is off
    const after2sOpen = stepCompartmentPressure(after1s, false, false, 2);
    expect(after2sOpen).toBeCloseTo(after1s - 50, 5);
    expect(isBreathablePressure(after2sOpen)).toBe(false);
    expect(vacuumExposureSeverity(after2sOpen)).toBe("hypoxia");

    // Full depressurization clamps at 0 kPa (vacuum)
    const empty = stepCompartmentPressure(after2sOpen, true, true, 5);
    expect(empty).toBe(0);
    expect(isBreathablePressure(empty)).toBe(false);
    expect(vacuumExposureSeverity(empty)).toBe("vacuum");
  });

  it("repressurizes smoothly when sealed and powered, and holds pressure when unpowered", () => {
    const held = stepCompartmentPressure(30, false, true, 2, false);
    expect(held).toBe(30);

    const rising = stepCompartmentPressure(30, false, true, 2, true);
    expect(rising).toBe(60);
    expect(isBreathablePressure(rising)).toBe(true);
    expect(vacuumExposureSeverity(rising)).toBe("none");

    const capped = stepCompartmentPressure(rising, false, true, 10, true);
    expect(capped).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("classifies breathability and exposure severity thresholds deterministically", () => {
    expect(isBreathablePressure(101.3)).toBe(true);
    expect(isBreathablePressure(60)).toBe(true);
    expect(isBreathablePressure(59.99)).toBe(false);
    expect(isBreathablePressure(0)).toBe(false);
    expect(isBreathablePressure(Number.NaN)).toBe(false);

    expect(vacuumExposureSeverity(101.3)).toBe("none");
    expect(vacuumExposureSeverity(60)).toBe("none");
    expect(vacuumExposureSeverity(59.9)).toBe("hypoxia");
    expect(vacuumExposureSeverity(15)).toBe("hypoxia");
    expect(vacuumExposureSeverity(14.9)).toBe("vacuum");
    expect(vacuumExposureSeverity(0)).toBe("vacuum");
    expect(vacuumExposureSeverity(Number.NaN)).toBe("vacuum");
  });

  it("equalizes pressure across an open door over time while conserving air when unpowered (#892)", () => {
    const start = [
      { id: "lock", pressureKpa: 0, volume: 4, vented: false, breached: false },
      {
        id: "hall",
        pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
        volume: 16,
        vented: false,
        breached: false,
      },
      {
        id: "bridge",
        pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
        volume: 12,
        vented: false,
        breached: false,
      },
    ];
    const links = [{ a: "lock", b: "hall", widthM: 1 }];

    // After 0.25 s, air moves smoothly from hall into lock; bridge behind a shut door is unchanged.
    const mid = stepCompartmentNetwork(start, links, 0.25, false);
    expect(mid.get("lock")!).toBeGreaterThan(20);
    expect(mid.get("lock")!).toBeLessThan(80);
    expect(mid.get("hall")!).toBeLessThan(COMPARTMENT_PRESSURE.nominalKpa);
    expect(mid.get("hall")!).toBeGreaterThan(mid.get("lock")!);
    expect(mid.get("bridge")).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Volume-weighted total air is conserved across {lock, hall}.
    const massBefore = 0 * 4 + COMPARTMENT_PRESSURE.nominalKpa * 16;
    const massMid = mid.get("lock")! * 4 + mid.get("hall")! * 16;
    expect(massMid).toBeCloseTo(massBefore, 4);

    // Settled state snaps cleanly to exact weighted average and stops changing.
    const settled = stepCompartmentNetwork(start, links, 5, false);
    const expectedMean = Math.round((massBefore / 20) * 1e6) / 1e6;
    expect(settled.get("lock")).toBe(expectedMean);
    expect(settled.get("hall")).toBe(expectedMean);
    const again = stepCompartmentNetwork(
      start.map((r) => ({ ...r, pressureKpa: settled.get(r.id)! })),
      links,
      1,
      false,
    );
    expect(again.get("lock")).toBe(settled.get("lock"));
    expect(again.get("hall")).toBe(settled.get("hall"));
  });

  it("empties rooms connected to a breach while closed doors hold and life support restores sealed rooms (#892)", () => {
    let pressures = new Map<string, number>([
      ["lock", COMPARTMENT_PRESSURE.nominalKpa],
      ["hall", COMPARTMENT_PRESSURE.nominalKpa],
      ["bridge", COMPARTMENT_PRESSURE.nominalKpa],
    ]);
    const links = [{ a: "lock", b: "hall", widthM: 1 }];
    expect(
      connectedUnsealedRooms(
        ["lock", "hall", "bridge"],
        links,
        new Set(["lock"]),
      ),
    ).toEqual(new Set(["lock", "hall"]));

    // Open lock + open door to hall drains lock first, then hall, even with powered life support.
    for (let i = 0; i < 20; i++) {
      pressures = stepCompartmentNetwork(
        [
          {
            id: "lock",
            pressureKpa: pressures.get("lock")!,
            volume: 6,
            vented: false,
            breached: true,
          },
          {
            id: "hall",
            pressureKpa: pressures.get("hall")!,
            volume: 10,
            vented: false,
            breached: false,
          },
          {
            id: "bridge",
            pressureKpa: pressures.get("bridge")!,
            volume: 12,
            vented: false,
            breached: false,
          },
        ],
        links,
        1,
        true,
      );
    }
    expect(pressures.get("lock")).toBe(0);
    expect(pressures.get("hall")).toBe(0);
    expect(pressures.get("bridge")).toBe(COMPARTMENT_PRESSURE.nominalKpa);

    // Closing the door between lock and hall seals hall so powered life support brings it back.
    const recovered = stepCompartmentNetwork(
      [
        {
          id: "lock",
          pressureKpa: 0,
          volume: 6,
          vented: false,
          breached: true,
        },
        {
          id: "hall",
          pressureKpa: 0,
          volume: 10,
          vented: false,
          breached: false,
        },
        {
          id: "bridge",
          pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
          volume: 12,
          vented: false,
          breached: false,
        },
      ],
      [],
      5,
      true,
    );
    expect(recovered.get("lock")).toBe(0);
    expect(recovered.get("hall")).toBe(75);
    expect(recovered.get("bridge")).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });

  it("scales hull leaks by hole size (cells / 16) and lets powered life support fight small leaks (#892)", () => {
    // 1 lost cell (1/16 -> 1.5625 kPa/s) and 8 lost cells (0.5 m -> 12.5 kPa/s) hold against 15 kPa/s life support.
    for (const cells of [1, 8]) {
      const next = stepCompartmentNetwork(
        [
          {
            id: "hull-room",
            pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
            volume: 10,
            vented: false,
            breached: false,
            hullLeakFraction: cells / COMPARTMENT_PRESSURE.fullLeakHullCells,
          },
        ],
        [],
        5,
        true,
      );
      expect(next.get("hull-room")).toBe(COMPARTMENT_PRESSURE.nominalKpa);
    }

    // Unpowered 1-cell hole drains slowly at 25/16 = 1.5625 kPa/s.
    const unpowered = stepCompartmentNetwork(
      [
        {
          id: "hull-room",
          pressureKpa: COMPARTMENT_PRESSURE.nominalKpa,
          volume: 10,
          vented: false,
          breached: false,
          hullLeakFraction: 1 / COMPARTMENT_PRESSURE.fullLeakHullCells,
        },
      ],
      [],
      4,
      false,
    );
    expect(unpowered.get("hull-room")).toBeCloseTo(
      COMPARTMENT_PRESSURE.nominalKpa - (25 / 16) * 4,
      4,
    );

    // 12 lost cells (18.75 kPa/s vs 15 kPa/s life support -> -3.75 kPa/s) in a room open to a
    // powered neighbour settles at a lower steady-state pressure and then stops changing.
    let state = new Map<string, number>([
      ["holed", COMPARTMENT_PRESSURE.nominalKpa],
      ["next", COMPARTMENT_PRESSURE.nominalKpa],
    ]);
    const links = [{ a: "holed", b: "next", widthM: 1 }];
    for (let i = 0; i < 40; i++) {
      state = stepCompartmentNetwork(
        [
          {
            id: "holed",
            pressureKpa: state.get("holed")!,
            volume: 20,
            vented: false,
            breached: false,
            hullLeakFraction: 12 / COMPARTMENT_PRESSURE.fullLeakHullCells,
          },
          {
            id: "next",
            pressureKpa: state.get("next")!,
            volume: 20,
            vented: false,
            breached: false,
          },
        ],
        links,
        0.5,
        true,
      );
    }
    expect(state.get("holed")!).toBeLessThan(COMPARTMENT_PRESSURE.nominalKpa);
    expect(state.get("holed")!).toBeGreaterThan(
      COMPARTMENT_PRESSURE.breathableThresholdKpa,
    );
    // Once settled at steady state, further steps return exact unchanged pressures.
    const afterSettle = stepCompartmentNetwork(
      [
        {
          id: "holed",
          pressureKpa: state.get("holed")!,
          volume: 20,
          vented: false,
          breached: false,
          hullLeakFraction: 12 / COMPARTMENT_PRESSURE.fullLeakHullCells,
        },
        {
          id: "next",
          pressureKpa: state.get("next")!,
          volume: 20,
          vented: false,
          breached: false,
        },
      ],
      links,
      0.05,
      true,
    );
    expect(afterSettle.get("holed")).toBe(state.get("holed"));
    expect(afterSettle.get("next")).toBe(state.get("next"));

    // 16 lost cells (1.0 m full breach) empties the room and open neighbour while a closed room holds.
    let full = new Map<string, number>([
      ["holed", COMPARTMENT_PRESSURE.nominalKpa],
      ["open-next", COMPARTMENT_PRESSURE.nominalKpa],
      ["closed-next", COMPARTMENT_PRESSURE.nominalKpa],
    ]);
    for (let i = 0; i < 20; i++) {
      full = stepCompartmentNetwork(
        [
          {
            id: "holed",
            pressureKpa: full.get("holed")!,
            volume: 10,
            vented: false,
            breached: false,
            hullLeakFraction: 1,
          },
          {
            id: "open-next",
            pressureKpa: full.get("open-next")!,
            volume: 10,
            vented: false,
            breached: false,
          },
          {
            id: "closed-next",
            pressureKpa: full.get("closed-next")!,
            volume: 10,
            vented: false,
            breached: false,
          },
        ],
        [{ a: "holed", b: "open-next", widthM: 1 }],
        1,
        true,
      );
    }
    expect(full.get("holed")).toBe(0);
    expect(full.get("open-next")).toBe(0);
    expect(full.get("closed-next")).toBe(COMPARTMENT_PRESSURE.nominalKpa);
  });
});
