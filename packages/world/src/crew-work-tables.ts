import { table, t } from "spacetimedb/server";

/**
 * Private: whose hands are busy with something, for the pictures only. Written when somebody starts
 * and gone when they end or walk on, never while it lasts. No rule reads it.
 */
export const crewWork = table(
  {
    name: "crew_work",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    characterId: t.string().primaryKey(),
    /** Ship or station the body was on when this was written. */
    shipId: t.string(),
    /** `CREW_WORK_KINDS` of crew-work.ts. */
    kind: t.string(),
    /** What the hands go to: ship-local metres, and metres over the floor. */
    x: t.f32(),
    y: t.f32(),
    heightM: t.f32(),
    startedMicros: t.u64(),
    /** What passed through the hands last: `+` into them or `-` out of them, and its definition. */
    thing: t.string().default(""),
    passedMicros: t.u64().default(0n),
  },
);
