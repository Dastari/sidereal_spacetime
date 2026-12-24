/** Private rows that hold figures of a flight as precisely as a player sees them (#512). Written
 * only when the shown figure changes, by shown-figures.ts and scanner-sight.ts; the exact rows stay
 * the authority. No row: the view reads the exact ones. */
import { table, t } from "spacetimedb/server";

/** Engine heat in whole percent, from `ship_running`. */
export const shipBurnerShown = table(
  { name: "ship_burner_shown" },
  {
    shipId: t.string().primaryKey(),
    requested: t.bool(),
    active: t.bool(),
    locked: t.bool(),
    heat: t.f64(),
  },
);
/** All fuel of a ship to a tenth of a litre. */
export const shipFuelShown = table(
  { name: "ship_fuel_shown" },
  {
    shipId: t.string().primaryKey(),
    remainingL: t.f64(),
    capacityL: t.f64(),
  },
);
/** Each tank of a ship in whole litres. JSON of `ShownTank[]`. */
export const shipTanksShown = table(
  { name: "ship_tanks_shown" },
  { shipId: t.string().primaryKey(), tanksJson: t.string() },
);
/** How strong the plume of each engine of a ship looks, in sixteenths. The engines are those of
 * `ship_running_order.engines`. `jetsJson` is empty since #558; a row that still has it is from
 * before, and counts as no row. */
export const shipJetsShown = table(
  { name: "ship_jets_shown" },
  {
    shipId: t.string().primaryKey(),
    jetsJson: t.string(),
    steps: t.array(t.u8()).default([]),
    redline: t.bool().default(false),
  },
);
/** Every engine of a ship in whole percent of its thrust, for its owner. Places and the empty
 * `percentJson` as above. */
export const shipEnginesShown = table(
  { name: "ship_engines_shown" },
  {
    shipId: t.string().primaryKey(),
    percentJson: t.string(),
    percent: t.array(t.u8()).default([]),
  },
);
/** Which ships are inside each scanner's range and arc, as of the last committed step. Not whether
 * the scanner works. JSON, see scanner-sight.ts. */
export const scannerSight = table(
  { name: "scanner_sight" },
  { observerId: t.string().primaryKey(), sightJson: t.string() },
);
