import { table, t } from "spacetimedb/server";

/** A cover fitted to a ship (`content/ship-covers.ts`), one row for each kind. Private. The item itself has
 * no row while it is fitted: its id stands here. */
export const shipCover = table(
  {
    name: "ship_cover",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `${shipId}/${kind}` */
    key: t.string().primaryKey(),
    shipId: t.string(),
    kind: t.string(),
    itemId: t.string(),
    fittedMicros: t.u64(),
    /** Pin source of the fitted cover, kept so fitting never erases `"crafted"` (#1045). */
    source: t.string().default(""),
  },
);
/** What others see of a ship: which kinds are covered, such as `engines,dishes`. */
export const visibleShipCoversProjection = t.row("ShipCoversSeen", {
  shipId: t.string().primaryKey(),
  kinds: t.string(),
});
