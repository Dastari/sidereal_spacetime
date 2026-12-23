/**
 * Items that belong to one character for good (wiki `Design/Features/Proposed/RPG Item Rolls and
 * Uniques`). Private; no row means that the item can still change hands.
 */
import { table, t } from "spacetimedb/server";

export const itemBinding = table(
  {
    name: "item_binding",
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    itemId: t.string().primaryKey(),
    characterId: t.string(),
    /** "equip" or "pickup": what bound it. */
    cause: t.string(),
    boundMicros: t.u64(),
  },
);
