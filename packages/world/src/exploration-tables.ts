import { t, table } from "spacetimedb/server";
const fields = () => ({
  key: t.string().primaryKey(),
  characterId: t.string(),
  systemId: t.string(),
  level: t.u8(),
  chunkX: t.i32(),
  chunkY: t.i32(),
  encoding: t.string(),
  payload: t.byteArray(),
  exploredCount: t.u16(),
});
export const explorationChunk = table(
  {
    name: "exploration_chunk",
    indexes: [
      { accessor: "by_page", algorithm: "btree", columns: ["page"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  { ...fields(), page: t.string() },
);
export const explorationProjection = t.row("ExplorationChunkStatus", fields());
/** Where a character has been: one row for each star system, written once and never changed (#3145).
 * The chunks say it too, but a view that reads them runs again with every new piece of the map. */
export const systemVisit = table(
  {
    name: "system_visit",
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    key: t.string().primaryKey(),
    characterId: t.string(),
    systemId: t.string(),
    firstMicros: t.u64(),
  },
);
// The write cursor is separate from the read anchor. Moving within a page should not
// invalidate the materialized view unless a previously unknown cell was surveyed.
export const explorationCursor = table(
  { name: "exploration_cursor" },
  {
    characterId: t.string().primaryKey(),
    systemId: t.string(),
    shipId: t.string(),
    eva: t.bool(),
    revision: t.u64(),
    x: t.f64(),
    y: t.f64(),
    micros: t.u64(),
  },
);
export const explorationAnchor = table(
  { name: "exploration_anchor" },
  {
    characterId: t.string().primaryKey(),
    systemId: t.string(),
    pageX: t.i32(),
    pageY: t.i32(),
  },
);
export const explorationFocus = table(
  { name: "exploration_focus" },
  {
    connectionId: t.string(),
    characterId: t.string().primaryKey(),
    systemId: t.string(),
    pageX: t.i32(),
    pageY: t.i32(),
  },
);
