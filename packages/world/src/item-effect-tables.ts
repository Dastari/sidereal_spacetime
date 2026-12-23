/**
 * Effects of good items (wiki `Design/Features/Proposed/RPG Item Rolls and Uniques`). Private;
 * players see their own items and the bodies around them through filtered views.
 */
import { table, t } from "spacetimedb/server";

/** What effects a rolled item has. No row: none. */
export const itemEffect = table(
  { name: "item_effect" },
  {
    itemId: t.string().primaryKey(),
    /** A list of `ItemEffect` ids. */
    effectsJson: t.string(),
    ruleRevision: t.u32(),
  },
);
/** An effect that is at work on somebody, or that has to pause before it can start again. The row
 * goes when the pause is over. */
export const activeEffect = table(
  {
    name: "active_effect",
    indexes: [
      { accessor: "by_target", algorithm: "btree", columns: ["targetId"] },
      { accessor: "by_arena", algorithm: "btree", columns: ["arenaId"] },
    ],
  },
  {
    /** `<targetId>|<effect>` */
    id: t.string().primaryKey(),
    /** A character or a station drone. */
    targetId: t.string(),
    /** The arena of the drone, so that a view need not read drones that move. Empty for a character. */
    arenaId: t.string(),
    effect: t.string(),
    /** The character who caused it, and with what. */
    sourceId: t.string(),
    weaponId: t.string(),
    startedMicros: t.u64(),
    untilMicros: t.u64(),
    readyMicros: t.u64(),
    /** Burning: damage of a step. Shield: what it can still take. */
    amount: t.f64(),
    /** Burning: the next step, or 0 after the last. */
    stepMicros: t.u64(),
  },
);
