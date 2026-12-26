import { stepEngineHeat } from "./afterburner";

/** Instruments only. The flight computer still uses its own trip and relight rules.
 * Once per second sample the delivered load of this unit, then apply the same
 * 20 Hz heat curve for one second. Keep tenths of a percent so cooling reaches zero. */
export function driveHeat(previous: number, load: number, burning: boolean) {
  let state = { heat: previous / 1000, locked: false };
  for (let i = 0; i < 20; i++)
    state = stepEngineHeat(state, load, burning ? "burn" : "");
  return Math.round(state.heat * 1000);
}

/** Net flow through a tank, measured between consecutive one-second readings.
 * New tanks have no previous sample. A positive flow fills the tank. */
export function tankSample(litres: number, beforeMl?: number) {
  const ml = Math.round(litres * 1000);
  return { ml, flow: beforeMl === undefined ? undefined : ml - beforeMl };
}

export interface AirPlant {
  id: string;
  crewSupported: number;
  airSupplyM3s: number;
  share: number;
}
/** Crew demand as a fraction of working circulation capacity. This is a
 * calculated duty, not a measure of filter wear or oxygen consumption. */
export function airDuty(plants: readonly AirPlant[], aboard: number) {
  const capacity = plants.reduce(
    (sum, p) => sum + p.crewSupported * p.share,
    0,
  );
  const demand = capacity ? aboard / capacity : 0;
  return new Map(
    plants.map((p) => {
      const load = p.share * Math.min(1, demand);
      return [
        p.id,
        {
          load,
          overCapacity: p.share > 0 && demand > 1,
          airLps: p.airSupplyM3s * 1000 * load,
        },
      ] as const;
    }),
  );
}
