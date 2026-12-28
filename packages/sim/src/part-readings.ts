import { stepEngineHeat } from "./afterburner";

const STEPS = 20;
/** Instruments only. The flight computer still uses its own trip and relight rules.
 * Once per second: the load of this unit summed over the steps without afterburner,
 * and how many steps had it. The heat curve of 20 steps a second is applied to both,
 * so a short burst warms its unit by what it was. Tenths of a percent let it cool to zero. */
export function driveHeat(previous: number, load: number, lit: number) {
  const burn = Math.min(STEPS, lit),
    rest = burn < STEPS ? load / (STEPS - burn) : 0;
  let state = { heat: previous / 1000, locked: false };
  for (let i = 0; i < STEPS; i++)
    state = stepEngineHeat(state, rest, i < burn ? "burn" : "");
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
