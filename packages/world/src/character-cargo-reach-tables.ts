import { table, t } from "spacetimedb/server";

/**
 * Private (#758): which cargo root containers a character can spatially reach at their current
 * position. Written only by `syncCargoReach` (scoped-inventory-authority.ts) when the reachable
 * root set or deck stamp changes. Never an authority: grants, policies, beams, and contents are
 * checked live in the views, and any missing or stale stamp falls back to the exact position.
 */
export const characterCargoReach = table(
  { name: "character_cargo_reach" },
  {
    id: t.string().primaryKey(),
    instanceId: t.string(),
    deckId: t.string(),
    /** Non-position fingerprint of layout, doors, crates, roots, and station passages. */
    stamp: t.string(),
    /** Sorted JSON array of spatially reachable root container IDs. */
    rootsJson: t.string(),
  },
);
