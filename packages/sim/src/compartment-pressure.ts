/**
 * Pure deterministic prefab compartment atmosphere pressure model (#187).
 *
 * Models smooth depressurization when vented or unsealed to vacuum, smooth
 * repressurization when sealed and powered, breathable pressure threshold,
 * and vacuum/hypoxia exposure severity.
 */

export const COMPARTMENT_PRESSURE = {
  /** Nominal cabin atmosphere pressure (kPa, sea-level standard). */
  nominalKpa: 101.3,
  /** Minimum breathable pressure threshold (kPa). */
  breathableThresholdKpa: 60,
  /** Below this pressure, atmosphere is effectively vacuum hazard (kPa). */
  vacuumThresholdKpa: 15,
  /** Depressurization rate when vented or exposed to open vacuum (kPa/s). */
  depressurizeRateKpaPerSec: 25,
  /** Repressurization rate when sealed and life support is powered (kPa/s). */
  repressurizeRateKpaPerSec: 15,
} as const;

export type VacuumExposureSeverity = "none" | "hypoxia" | "vacuum";

const zero = (n: number) => (Object.is(n, -0) ? 0 : n);

function clampPressure(kPa: number): number {
  if (!Number.isFinite(kPa)) return 0;
  return zero(Math.max(0, Math.min(COMPARTMENT_PRESSURE.nominalKpa, kPa)));
}

/**
 * Step a compartment's pressure over `dtSeconds`:
 * - When `vented` is true OR `sealed` is false (open to vacuum), depressurizes smoothly to 0 kPa.
 * - When sealed (`!vented && sealed`) and `powered`, repressurizes smoothly to nominal 101.3 kPa.
 * - When sealed (`!vented && sealed`) and unpowered, holds its current pressure.
 */
export function stepCompartmentPressure(
  kPa: number,
  vented: boolean,
  sealed: boolean,
  dtSeconds: number,
  powered = true,
): number {
  const current = clampPressure(kPa);
  if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) return current;
  if (vented || !sealed) {
    const next =
      current - COMPARTMENT_PRESSURE.depressurizeRateKpaPerSec * dtSeconds;
    return clampPressure(Math.round(next * 1e6) / 1e6);
  }
  if (!powered) return current;
  const next =
    current + COMPARTMENT_PRESSURE.repressurizeRateKpaPerSec * dtSeconds;
  return clampPressure(Math.round(next * 1e6) / 1e6);
}

/** True when cabin atmosphere is breathable without a sealed helmet (>= 60 kPa). */
export function isBreathablePressure(kPa: number): boolean {
  return (
    Number.isFinite(kPa) && kPa >= COMPARTMENT_PRESSURE.breathableThresholdKpa
  );
}

/** Environmental exposure severity for an unsealed character at `kPa`. */
export function vacuumExposureSeverity(kPa: number): VacuumExposureSeverity {
  if (!Number.isFinite(kPa) || kPa < COMPARTMENT_PRESSURE.vacuumThresholdKpa)
    return "vacuum";
  if (kPa < COMPARTMENT_PRESSURE.breathableThresholdKpa) return "hypoxia";
  return "none";
}
