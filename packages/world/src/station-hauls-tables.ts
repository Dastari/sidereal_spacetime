/** Sealed crates between two stations (#1438). An open row is one that waits for somebody; whoever takes
 * it gets a row of their own. */
import { table, t } from "spacetimedb/server";

export const stationHaul = table(
  {
    name: "station_haul",
    public: false,
    indexes: [
      { accessor: "by_state", algorithm: "btree", columns: ["state"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      {
        accessor: "by_container",
        algorithm: "btree",
        columns: ["containerId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    fromStation: t.string(),
    toStation: t.string(),
    definitionId: t.string(),
    quantity: t.u32(),
    /** The fee. It is taken out of the purse over there when somebody takes the crate. */
    credits: t.u64(),
    /** Left behind by whoever took it. */
    deposit: t.u64(),
    /** open | taken | time | lost */
    state: t.string(),
    /** Who has it, or "". */
    characterId: t.string(),
    /** The crate in their ship. It is sealed as long as it stands here. */
    containerId: t.string(),
    /** When it was taken, or ended badly. */
    takenMicros: t.u64(),
    /** Up to when it has to be there, or 0. */
    endsMicros: t.u64(),
  },
);
/** What waits at the counter in front of the caller, and what they have on the way. */
export const visibleStationHaulProjection = t.row("VisibleStationHaul", {
  id: t.string().primaryKey(),
  fromName: t.string(),
  toName: t.string(),
  /** Only a system on this character's star chart. Empty if unknown. */
  toSystemId: t.string(),
  definitionId: t.string(),
  quantity: t.u32(),
  credits: t.u64(),
  deposit: t.u64(),
  sizeClass: t.string(),
  /** open | away (theirs, to somewhere else) | here (to this station) | carried (in their arms here) */
  state: t.string(),
  /** Theirs: it stands on the cargo grid of a ship of theirs that is docked here. */
  aboard: t.bool(),
  refusal: t.string(),
  endsMicros: t.u64(),
});
