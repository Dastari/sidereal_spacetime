/** The second-hand corner of a shop (#1438). */
import { table, t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";

/** One piece that a player sold and that has no shelf. It keeps its id, and with it the rows of its
 * bonuses, its effects, its pin and its maker, until somebody buys it. */
export const stationSecondHand = table(
  {
    name: "station_second_hand",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    itemId: t.string().primaryKey(),
    stationId: t.string(),
    shopId: t.string(),
    definitionId: t.string(),
    soldMicros: t.i64(),
  },
);
/** What lies in the corners of the shops in the room of the caller. The views of rolls, effects and
 * pins tell the rest of it, as for any item in sight. */
export const visibleSecondHandProjection = t.row("VisibleSecondHandRow", {
  itemId: t.string().primaryKey(),
  shopId: t.string(),
  definitionId: t.string(),
  credits: t.u64(),
  soldMicros: t.i64(),
});

/** Every piece of the station: the views of rolls, effects and pins read this far down. */
export const secondHandIds = (
  { db }: Pick<ViewCtx<InferSchema<typeof world>>, "db">,
  stationId: string,
) =>
  [...(db.stationSecondHand?.by_station.filter(stationId) ?? [])].map(
    ({ itemId }) => itemId,
  );
