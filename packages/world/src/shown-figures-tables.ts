/** Private rows that hold figures of a flight as precisely as a player sees them (#512). Written
 * only when the shown figure changes, by shown-figures.ts and scanner-sight.ts; the exact rows stay
 * the authority. No row: the view reads the exact ones. */
import { table, t } from "spacetimedb/server";

/** Engine heat in whole percent, from `ship_afterburner`. */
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
/** All fuel of a ship to a tenth of a litre, from `ship_propellant`. */
export const shipFuelShown = table(
  { name: "ship_fuel_shown" },
  {
    shipId: t.string().primaryKey(),
    remainingL: t.f64(),
    capacityL: t.f64(),
  },
);
/** Each tank of a ship in whole litres, from `ship_propellant`. JSON of `ShownTank[]`. */
export const shipTanksShown = table(
  { name: "ship_tanks_shown" },
  { shipId: t.string().primaryKey(), tanksJson: t.string() },
);
/** Jets of a ship that can be seen firing, from `actuator_output`. JSON of `ShownJet[]`. */
export const shipJetsShown = table(
  { name: "ship_jets_shown" },
  { shipId: t.string().primaryKey(), jetsJson: t.string() },
);
/** Every firing engine of a ship in whole percent of its thrust, for its owner. JSON, percent by
 * actuator ID. */
export const shipEnginesShown = table(
  { name: "ship_engines_shown" },
  { shipId: t.string().primaryKey(), percentJson: t.string() },
);
/** Which ships are inside each scanner's range and arc, as of the last committed step. Not whether
 * the scanner works. JSON, see scanner-sight.ts. */
export const scannerSight = table(
  { name: "scanner_sight" },
  { observerId: t.string().primaryKey(), sightJson: t.string() },
);
