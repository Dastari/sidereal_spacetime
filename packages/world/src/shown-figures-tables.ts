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
    brakeMode: t.string().default(""),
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
/** Compact per-ship engine plumes and thrust percent, keyed by `ship_running_order.runId` (#558).
 * Replaces both `ship_engines_shown` and `ship_jets_shown` for ships that have a `runId`. */
export const shipPlumes = table(
  { name: "ship_plumes" },
  {
    id: t.u32().primaryKey(),
    percent: t.array(t.u8()),
    redline: t.bool(),
  },
);
/** Compact per-ship shown fuel in tenths of a litre, keyed by `ship_running_order.runId` (#558). */
export const shipFuelMeter = table(
  { name: "ship_fuel_meter" },
  {
    id: t.u32().primaryKey(),
    remainingTenths: t.u32(),
    capacityL: t.f64(),
  },
);
/** Compact per-ship stores as their cards show them, keyed by `ship_running_order.runId` (#1220). The
 * lists follow `ship_running_order.stores`. Written at most once a second, by `savePowerMeter`. */
export const shipPowerMeter = table(
  { name: "ship_power_meter" },
  {
    id: t.u32().primaryKey(),
    /** Whole percent of what fits, in joules; capacitors in steps of five. */
    energyJ: t.array(t.f64()),
    /** Watts into the store, or out of it when negative. Two digits. */
    flowW: t.array(t.f32()),
    /** The whole ship: what is stored, made and asked for. Four digits; -1 before release 46. */
    totalJ: t.f64().default(-1),
    generationW: t.f64().default(-1),
    demandW: t.f64().default(-1),
    /** Electrical signal before weapon heat and running dark. -1 until the first solve. */
    thermal: t.f64().default(-1),
    em: t.f64().default(-1),
    /** Exact uncommitted shot-budget joules by budget id for ships with hold-to-charge weapons; empty otherwise. */
    railBanksJson: t.string().default(""),
  },
);
/** Same run id and rounding as ship_power_meter. The ping button only needs the crossing.
 * Keep the cost too so a tuning change can immediately fall back to the displayed charge. */
export const shipPingCharge = table(
  { name: "ship_ping_charge" },
  {
    id: t.u32().primaryKey(),
    costJ: t.f64(),
    low: t.bool(),
  },
);
/** Compact per-ship shown afterburner state, keyed by `ship_running_order.runId` (#558).
 * `flags`: bit 0 = requested, bit 1 = active (`mode === "burn"`), bit 2 = locked,
 * bit 3 = plain Space brake, bit 4 = Shift+Space emergency stop. */
export const shipBurnerMeter = table(
  { name: "ship_burner_meter" },
  {
    id: t.u32().primaryKey(),
    flags: t.u8(),
    heatPct: t.u8(),
  },
);
/** Which ships are inside each scanner's range and arc, as of the last committed step. Not whether
 * the scanner works. JSON, see scanner-sight.ts. */
export const scannerSight = table(
  { name: "scanner_sight" },
  { observerId: t.string().primaryKey(), sightJson: t.string() },
);

/** Private samples by installed UUID. Includes the last air checkpoint for pressure recovery. */
export const shipInstruments = table(
  { name: "ship_instruments" },
  { shipId: t.string().primaryKey(), samplesJson: t.string() },
);
