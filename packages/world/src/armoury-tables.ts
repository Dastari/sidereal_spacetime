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
/** A player's own gun loaded with rounds that cost nothing: test rounds, or any
 * reload in the arena. On leaving it keeps what was its own. */
export const armouryRounds = table(
  {
    name: "armoury_rounds",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    weaponId: t.string().primaryKey(),
    characterId: t.string(),
    /** Rounds or energy in it that the player paid for. */
    own: t.f64(),
  },
);
export const armouryCopyProjection = t.row("ArmouryTestItem", {
  itemId: t.string().primaryKey(),
});
