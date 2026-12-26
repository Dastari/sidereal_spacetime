import { table, t } from "spacetimedb/server";

/** What a character knows of a station (#1808). Private: `own_station_maps` shows a player the rows of
 * the character they play. Written only when something new is learned. */
export const characterStationMap = table(
  {
    name: "character_station_map",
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
    /** `<characterId>|<stationId>` */
    key: t.string().primaryKey(),
    characterId: t.string(),
    owner: t.identity(),
    stationId: t.string(),
    /** The layout and the name as they were then: a station far away is remembered, not looked up. */
    planId: t.string(),
    planRevision: t.u32(),
    name: t.string(),
    /** Ids of rooms of the plan; see `StationMapMemory`. */
    seen: t.array(t.string()),
    told: t.array(t.string()),
  },
);
export const ownStationMapProjection = t.row("OwnStationMap", {
  stationId: t.string().primaryKey(),
  planId: t.string(),
  planRevision: t.u32(),
  name: t.string(),
  seen: t.array(t.string()),
  told: t.array(t.string()),
});
