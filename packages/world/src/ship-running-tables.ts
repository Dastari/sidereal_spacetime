import { table, t } from "spacetimedb/server";

/** What changes at every step of a running ship, in one small private row (#558). SpacetimeDB logs
 * the whole old and the whole new row of every write, so these figures have no place in the wide
 * rows. With a row here its figures are the authority, and the same columns of the wide rows
 * (`ship_propellant`, `ship_power_state`, `ship_afterburner`) are only what they once were. No row:
 * the wide rows count. Read and written only by ship-running.ts. */
export const shipRunning = table(
  { name: "ship_running" },
  {
    shipId: t.string().primaryKey(),
    /** Tick of `burns`; 0 when the ship never fired an engine. */
    burnTick: t.u64(),
    energyJ: t.f64(),
    generationW: t.f64(),
    demandW: t.f64(),
    /** Heat of the main engines, 0 to 1. */
    heat: t.f64(),
    /** Litres in each tank, in the order of `ship_running_order.tanks`. */
    fuelL: t.array(t.f64()),
    /** Newton-seconds of the last step that fired, not yet paid for in fuel and power. */
    burns: t.array(t.f32()),
    /** The strongest nozzle of each drive, 0 to 1. */
    throttles: t.array(t.f32()),
  },
);
/**
 * Compact per-step running figures keyed by a 4-byte integer ID (#558), avoiding the 36-byte
 * `shipId` UUID string and redundant `throttles` list on every flight step. `ship_running_order.runId`
 * names the ship's row here (0 means legacy `ship_running` or wide rows). Read and written only by
 * `ship-running.ts`.
 */
export const shipRun = table(
  { name: "ship_run" },
  {
    id: t.u32().primaryKey(),
    /** Tick of `burns`; 0 when the ship never fired an engine. */
    burnTick: t.u64(),
    /** -1 while the exact total is derived from ship_charge. */
    energyJ: t.f64(),
    generationW: t.f32(),
    demandW: t.f32(),
    /** Heat of the main engines, 0 to 1. */
    heat: t.f32(),
    /** Litres in each tank, in the order of `ship_running_order.tanks`. */
    fuelL: t.array(t.f64()),
    /** Newton-seconds of the last step that fired, trailing zeros omitted. Order: `ship_running_order.burns`. */
    burns: t.array(t.f32()),
  },
);
/** Joules in each store of a ship. Its own row, because everybody aboard reads it and it seldom
 * changes. Order: `ship_running_order.stores`. */
export const shipCharge = table(
  { name: "ship_charge" },
  { shipId: t.string().primaryKey(), energyJ: t.array(t.f64()) },
);
/** What the places in the lists above and in the shown rows stand for. Written when a ship is
 * built, refitted or compiled. */
export const shipRunningOrder = table(
  { name: "ship_running_order" },
  {
    shipId: t.string().primaryKey(),
    /** `ship_propellant` IDs. */
    tanks: t.array(t.string()),
    /** Grid device IDs, then pulse/UUID slots for unfinished weapon pulses. */
    stores: t.array(t.string()),
    /** Power device mounts, with `SIDE` behind them for the sideways nozzles of a thruster. */
    burns: t.array(t.string()),
    /** Blueprint mounts of drives, without the nozzle. */
    drives: t.array(t.string()),
    /** Actuator IDs, and beside each its public blueprint mount or "". */
    engines: t.array(t.string()),
    sources: t.array(t.string()),
    /** Row id in `ship_run` (#558); 0 while the ship still lives in `ship_running` or wide rows. */
    runId: t.u32().default(0),
  },
);
