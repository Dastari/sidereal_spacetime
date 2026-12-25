/** Goods that a station asked for (#1438). A row lives as long as the order does: once it is filled only
 * the record of the shops (`station_stock_change`) and the receipt of the player remain. */
import { table, t } from "spacetimedb/server";

export const stationOrder = table(
  {
    name: "station_order",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      { accessor: "by_ends", algorithm: "btree", columns: ["endsMicros"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    shopId: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
    /** For all of it. Taken out of the purse when somebody takes the order. */
    credits: t.u64(),
    /** open | taken | late */
    state: t.string(),
    /** Who has it, or "". */
    characterId: t.string(),
    createdMicros: t.u64(),
    /** When it was taken, or came too late. */
    takenMicros: t.u64(),
    /** Up to when it can be brought, or 0 while nobody has it. */
    endsMicros: t.u64(),
  },
);
/** The board of the shops in this room. Whoever has an order is not named. */
export const visibleStationOrderProjection = t.row("VisibleStationOrder", {
  id: t.string().primaryKey(),
  shopId: t.string(),
  definitionId: t.string(),
  quantity: t.u32(),
  credits: t.u64(),
  /** open | mine | taken */
  state: t.string(),
  /** Mine: what stands on the cargo grid of the docked ships of the caller. */
  have: t.u32(),
  /** Mine: where the rest lies that is aboard and not on the grid, or "". */
  refusal: t.string(),
});
