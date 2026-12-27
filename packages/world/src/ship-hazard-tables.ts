import { table, t } from "spacetimedb/server";

/** Lightning that goes for a ship (`LIGHTNING` of the sim): there from the thin leader until a moment after
 * the strike. */
const strike = {
  shipId: t.string().primaryKey(),
  /** The shape of the crack. */
  seed: t.u32(),
  /** The leader begins, and the strike hits. */
  startMicros: t.u64(),
  hitMicros: t.u64(),
  /** Where it hits, in metres of the ship: x to starboard, y ahead. */
  localX: t.f64(),
  localY: t.f64(),
  /** A rock beside the ship catches it, at this place in the system. */
  caught: t.bool(),
  x: t.f64(),
  y: t.f64(),
  /** What it hit: "shield", "hull", "rock" or "none", and nothing before that. */
  result: t.string(),
};
export const shipLightning = table(
  { name: "ship_lightning" },
  {
    ...strike,
    damage: t.f64(),
    /** System-zone key so a live edit can cancel a strike during its warning. */
    zoneKey: t.string().default(""),
  },
);
export const visibleShipLightningProjection = t.row(
  "VisibleShipLightningProjection",
  strike,
);
