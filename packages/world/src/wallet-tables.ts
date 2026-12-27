/**
 * Money beside credits, the record of every change, and jobs (#716). All private. Credits stay in
 * `character_wallet`.
 */
import { table, t } from "spacetimedb/server";

/** What a character has of one kind of money that is not credits. */
export const characterCurrency = table(
  {
    name: "character_currency",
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
    /** JSON [characterId, currency]. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    currency: t.string(),
    balance: t.u64(),
    /** Everything ever earned. Spending does not lower it. */
    earned: t.u64(),
    revision: t.u64(),
    updatedMicros: t.i64(),
  },
);
/** One change of one balance, credits too. Never edited and never removed. */
export const currencyChange = table(
  {
    name: "currency_change",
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
    /** JSON [characterId, currency, revision of the balance after it]. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    currency: t.string(),
    delta: t.i64(),
    balance: t.u64(),
    reason: t.string(),
    /** Item, job or ship it was for. */
    ref: t.string(),
    operationId: t.string(),
    createdMicros: t.i64(),
  },
);
/** The last job of a kind that a character took. */
export const characterJob = table(
  {
    name: "character_job",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      { accessor: "by_state", algorithm: "btree", columns: ["state"] },
    ],
  },
  {
    /** JSON [characterId, jobId]. */
    id: t.string().primaryKey(),
    characterId: t.string(),
    jobId: t.string(),
    stationId: t.string(),
    systemId: t.string(),
    /** x and y of each point in turn, then of the station. World metres. */
    route: t.array(t.f64()),
    pointsDone: t.u32(),
    /** active | done | paid | dropped */
    state: t.string(),
    takenMicros: t.i64(),
    updatedMicros: t.i64(),
    /** How many of these were paid. */
    paidCount: t.u32(),
    reserved: t.u64().default(0n),
    reason: t.string().default(""),
  },
);

export const ownCurrencyProjection = t.row("OwnCurrency", {
  currency: t.string().primaryKey(),
  balance: t.u64(),
  earned: t.u64(),
});
export const ownCurrencyChangeProjection = t.row("OwnCurrencyChange", {
  id: t.string().primaryKey(),
  currency: t.string(),
  delta: t.i64(),
  reason: t.string(),
  createdMicros: t.i64(),
});
export const ownJobProjection = t.row("OwnJob", {
  jobId: t.string().primaryKey(),
  stationId: t.string(),
  systemId: t.string(),
  state: t.string(),
  pointsDone: t.u32(),
  points: t.u32(),
  /** Where to fly now: the next point, or the station once all are done. */
  x: t.f64(),
  y: t.f64(),
  /** When the next one can be taken. */
  readyMicros: t.i64(),
  reserved: t.u64(),
  reason: t.string(),
});
