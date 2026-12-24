import { table, t } from "spacetimedb/server";

/** Ships that wait for a tow home from another star system (#248). Private; a row lives until the tow
 * comes, is called off or the ship is hit. */
export const shipTow = table(
  { name: "ship_tow" },
  { shipId: t.string().primaryKey(), endsMicros: t.u64() },
);
export const ownShipTowProjection = t.row("ShipTowReading", {
  shipId: t.string().primaryKey(),
  endsMicros: t.u64(),
});
