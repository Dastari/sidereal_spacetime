/** Every change that a shipyard made to a ship of a player (#985). Private, and never pruned. */
import { table, t } from "spacetimedb/server";

export const shipBuild = table(
  {
    name: "ship_build",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `<shipId>@<revision of the ship after the change>`. */
    id: t.string().primaryKey(),
    shipId: t.string(),
    /** The design after the change: what this server has checked and built. */
    blueprintSha256: t.string(),
    stationId: t.string(),
    characterId: t.string(),
    operationId: t.string(),
    /** What was done to the ship: JSON of `VesselCommand[]`, with the ids that the pieces got. */
    commands: t.string(),
    /** JSON {own, bought, back}: goods of the player, goods of the shops, goods given back. */
    goods: t.string(),
    credits: t.u64(),
    createdMicros: t.i64(),
  },
);
