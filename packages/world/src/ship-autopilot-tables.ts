import { table, t } from "spacetimedb/server";

/** The autopilot order of a ship (wiki `Systems/Flight and IFCS`, "Autopilot"). It belongs to the
 * ship, not to the seat: it flies on when the pilot leaves the helm. Private. No row: never used.
 * Written when the order or its stage changes, never per step. */
export const shipAutopilot = table(
  {
    name: "ship_autopilot",
    indexes: [
      { accessor: "by_active", algorithm: "btree", columns: ["active"] },
    ],
  },
  {
    shipId: t.string().primaryKey(),
    active: t.bool(),
    systemId: t.string(),
    goalX: t.f64(),
    goalY: t.f64(),
    /** The point it flies to first, to go around something solid. On its way into a berth: the gate it
     * still has to fly through. */
    legX: t.option(t.f64()),
    legY: t.option(t.f64()),
    /** Aligning | Cruising | Approach | Braking | Docking | Undocking | Waiting | Stopping; "" when it does not fly. */
    stage: t.string(),
    /** Why it stops or stopped, "" while it flies to its goal. */
    reason: t.string(),
    /** Who gave the order at the helm. It grants nothing. */
    orderedBy: t.string(),
    stageMicros: t.u64(),
    /** Supercruise runs that ended early, one after the other, and when to try again. */
    attempts: t.u32(),
    retryMicros: t.u64(),
    /** Since when drive, computer or power have been missing; 0: all there. */
    lostMicros: t.u64(),
    /** Since when nobody has been aboard; 0: somebody is. */
    aloneMicros: t.u64(),
    /** The berth it flies into or out of (`station_berth_claim.berth_key`); "" on any other flight. */
    dock: t.string().default(""),
    /** Since when it has not moved on the way into its berth; 0: it moves. */
    stillMicros: t.u64().default(0n),
    /** `dock` is the berth it leaves. */
    leaves: t.bool().default(false),
  },
);
export const ownShipAutopilotProjection = t.row("AutopilotReading", {
  shipId: t.string().primaryKey(),
  active: t.bool(),
  goalX: t.f64(),
  goalY: t.f64(),
  stage: t.string(),
  reason: t.string(),
  /** Under fire until then; 0: no hits yet. */
  struckUntilMicros: t.u64(),
});
