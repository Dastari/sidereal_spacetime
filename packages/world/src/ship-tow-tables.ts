import { table, t } from "spacetimedb/server";

/** Ships that wait for a tow home from another star system (#248). A row lives until the tow comes, is
 * called off, or the ship is hit or fires. Whoever sees the ship sees that it waits. */
export const shipTow = table(
  { name: "ship_tow" },
  {
    shipId: t.string().primaryKey(),
    endsMicros: t.u64(),
    requestedBy: t.string().default(""),
  },
);
export const visibleShipTowProjection = t.row("ShipTowReading", {
  shipId: t.string().primaryKey(),
  endsMicros: t.u64(),
});
