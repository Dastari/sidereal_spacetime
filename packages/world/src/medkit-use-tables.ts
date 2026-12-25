import { table, t } from "spacetimedb/server";
/** Private (#470): medkit uses running now. A row exists only for the 2 s of a use. */
export const medkitUse = table(
  { name: "medkit_use" },
  {
    characterId: t.string().primaryKey(),
    itemId: t.string(),
    definitionId: t.string(),
    startedMicros: t.u64(),
    finishMicros: t.u64(),
    /** The stance at the start (sim `MedkitStance`): any change stops the use. */
    seat: t.string(),
    hand: t.string(),
    kit: t.string(),
    /** Slow Dose (#471): heals over time instead of at once. */
    slow: t.bool().default(false),
    /** Who is treated (#1465), "" for the user's own wounds. */
    patientId: t.string().default(""),
  },
);
/** Private (#470): the wait before a character's next medkit, and how the latest use ended. Kept
 * through death, reconnecting and switching character, so none of them shortens the wait. */
export const medkitWait = table(
  { name: "medkit_wait" },
  {
    characterId: t.string().primaryKey(),
    /** Rises by one each time a use ends. */
    sequence: t.u64(),
    readyMicros: t.u64(),
    endedMicros: t.u64(),
    /** "healed", or the interruption that ended the use. */
    outcome: t.string(),
    healed: t.f64(),
  },
);
