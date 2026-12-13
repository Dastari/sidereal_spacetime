import { describe, expect, it } from "vitest";
import {
  COMPARTMENT_PRESSURE,
  isBreathablePressure,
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
});
