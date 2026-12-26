import type { Instrument } from "./part-readings";
type Reading = { level: number; charging: boolean };

/** Only the sampled tank owns its indicator. Missing readings leave the bars dark. */
export function shipFuelGauges(
  stores: ReadonlyMap<string, Reading> | undefined,
  readings?: ReadonlyMap<string, Instrument>,
) {
  let gauges: Map<string, Reading> | undefined;
  if (readings)
    for (const [id, { level, filling }] of readings) {
      if (level === undefined) continue;
      gauges ??= new Map(stores);
      gauges.set(id, { level, charging: !!filling });
    }
  return gauges ?? stores;
}
