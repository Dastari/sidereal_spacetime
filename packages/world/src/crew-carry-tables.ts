import { table, t } from "spacetimedb/server";

/**
 * Private: who has a load in the arms. The load itself keeps its own rows: a crate its row and its
 * storage, goods their stack and the small storage they lie in on a floor. While this row is there,
 * nobody else can use, take or move them. Without it they stand where their own rows say, so a load
 * can be neither lost nor doubled, whatever happens to the carrier.
 */
export const crewCarry = table(
  {
    name: "crew_carry",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    characterId: t.string().primaryKey(),
    /** Ship or station the carrier is on, empty while outside. */
    shipId: t.string(),
    /** `crate`, or `item` for goods. */
    kind: t.string(),
    /** The id of the crate, or of the storage on the floor that holds the goods. */
    subjectId: t.string().unique(),
    /** What it looks like: the size of the crate, or the definition of the goods. */
    look: t.string(),
    grade: t.u8(),
    quantity: t.u32(),
    massKg: t.f32(),
    /** 1: one arm is enough. 2: both are full. */
    arms: t.u8(),
    /** Part of the walking pace that is left. */
    pace: t.f32(),
    startedMicros: t.u64(),
  },
);

/** Where the carrier stood last, about once a metre: there the load falls when the body is gone from
 * the deck. Apart from the row above, so that no view runs at every step. */
export const crewCarryStep = table(
  { name: "crew_carry_step", public: false },
  {
    characterId: t.string().primaryKey(),
    shipId: t.string(),
    deckId: t.string(),
    x: t.f64(),
    y: t.f64(),
    elevationM: t.f64(),
    /** Hits and stuns up to now: one more, and the load falls. */
    hits: t.u64(),
    stuns: t.u64(),
  },
);
