import { table, t } from "spacetimedb/server";

/** Private: who is in developer mode, and where their character was left (#876). The row goes when
 * they leave, disconnect or lose their session. */
export const developerSession = table(
  {
    name: "developer_session",
    public: false,
    indexes: [{ accessor: "by_owner", algorithm: "btree", columns: ["owner"] }],
  },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    enteredMicros: t.u64(),
    /** Ship or station they were on, or "". */
    floorId: t.string(),
    localX: t.f64(),
    localY: t.f64(),
    /** The last time a weapon reached them here, also when a shield took all of it. */
    hitMicros: t.u64(),
  },
);
