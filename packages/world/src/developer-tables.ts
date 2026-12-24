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

/** Private: vessels and maps of star systems that somebody works on in developer mode (#876). Never
 * removed by the server; "drop" only takes one out of the list. The first drafts were of vessels, and
 * the tables keep that name: a table with rows cannot be renamed. */
export const developerDraftTable = table(
  { name: "vessel_draft", public: false },
  {
    id: t.string().primaryKey(),
    name: t.string(),
    /** What it began with, or "". */
    source: t.string(),
    revision: t.u64(),
    documentJson: t.string(),
    /** The change that made this revision, so an answer that got lost can be asked again. */
    operationId: t.string(),
    createdBy: t.identity(),
    createdMicros: t.u64(),
    updatedBy: t.identity(),
    updatedMicros: t.u64(),
    droppedMicros: t.u64(),
    kind: t.string().default("vessel"),
  },
);
/** Private: who changed what in a draft, with the commands that take it back. */
export const developerDraftStep = table(
  {
    name: "vessel_draft_step",
    public: false,
    indexes: [
      { accessor: "by_draft", algorithm: "btree", columns: ["draftId"] },
    ],
  },
  {
    /** `<draft>:<n>`. */
    id: t.string().primaryKey(),
    draftId: t.string(),
    n: t.u32(),
    operationId: t.string(),
    principal: t.identity(),
    micros: t.u64(),
    words: t.string(),
    commandsJson: t.string(),
    undoJson: t.string(),
    undone: t.bool(),
  },
);
