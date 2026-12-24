import { table, t } from "spacetimedb/server";

/**
 * Per-ship steady-state flags for the world step (#943).
 *
 * A ship marks a subsystem resting only after a full solve confirms every rate of change
 * in that subsystem is zero (no charging/discharging, no burning/refilling, no pilot/transit,
 * no active shields/lasers/repair-bays/factory-loads, no open unshielded hatches or venting,
 * no active actuator commands). Any event that can disturb a ship clears the relevant flags
 * (or deletes its row). This table is purely a remembered shortcut, never an authority.
 */
export const shipRest = table(
  { name: "ship_rest" },
  {
    shipId: t.string().primaryKey(),
    /** Power, shields, lasers, fuel, and repair bays are in verified steady state. */
    power: t.bool(),
    /** Compiled flight definition, fittings, and zero-throttle actuator state are settled. */
    flight: t.bool(),
    /** Stable key of the settled flight compile (`bindingRev:compiledRev:inputHash`). */
    flightKey: t.string(),
    /** All compartment atmosphere rows of this ship are at steady equilibrium. */
    air: t.bool(),
    /** Count of `prefab_compartment_atmosphere` rows covered when `air` was set. */
    airRows: t.u32(),
    /** World tick when rest was last confirmed by a full solve. */
    checkedTick: t.u64(),
  },
);
