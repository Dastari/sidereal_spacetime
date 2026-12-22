import { table, t } from "spacetimedb/server";
/** Private (#471): level, points and pay limits of a character. No row means level 1, untouched. */
export const characterProgress = table(
  { name: "character_progress" },
  {
    characterId: t.string().primaryKey(),
    /** Total experience; the level is worked out from it. Never goes down. */
    experience: t.u64(),
    /** Rises with every change of the tree. A request names the one it saw. */
    treeRevision: t.u64(),
    lastOperationId: t.string(),
    day: t.u32(),
    dayBonus: t.u32(),
    hourStartMicros: t.u64(),
    hourPaid: t.u32(),
    /** The latest paid deed, for the message on screen. */
    gainSequence: t.u64(),
    gainDeed: t.string(),
    gainSkill: t.string(),
    gainAmount: t.u32(),
    gainMicros: t.u64(),
  },
);
/** Private (#471): what the last days already paid in each hour and day (sim `PastPay`), so work a
 * machine finished in the past counts towards the limit of its own hour. */
export const characterPastPay = table(
  { name: "character_past_pay" },
  { characterId: t.string().primaryKey(), pastJson: t.string() },
);
/** Private (#471): experience by use, one row for each skill a character has trained. */
export const characterSkill = table(
  {
    name: "character_skill",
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
    skill: t.string(),
    experience: t.u64(),
  },
);
/** Private (#471): the tree nodes a character has bought. */
export const characterTalent = table(
  {
    name: "character_talent",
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
    node: t.string(),
    learnedMicros: t.u64(),
  },
);
/** Private (#471): when a player last changed their steering or walking, to within 30 s. */
export const characterActivity = table(
  { name: "character_activity" },
  { characterId: t.string().primaryKey(), changedMicros: t.u64() },
);
/** Private (#471): deeds that already paid, so a repeat pays nothing. */
export const progressReceipt = table(
  {
    name: "progress_receipt",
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
    deed: t.string(),
    paidMicros: t.u64(),
  },
);
