/** Test copies from the station armoury (#490). */
import { table, t } from "spacetimedb/server";

/** An item that exists only for a visit. It goes when its taker or whoever
 * holds it leaves the station. */
export const armouryCopy = table(
  {
    name: "armoury_copy",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
    ],
  },
  {
    itemId: t.string().primaryKey(),
    /** Who took it from the crate. */
    characterId: t.string(),
    owner: t.identity(),
    stationId: t.string(),
  },
);
export const armouryCopyProjection = t.row("ArmouryTestItem", {
  itemId: t.string().primaryKey(),
});
