import { table, t } from "spacetimedb/server";

/** Private (#511): where in the ship a body is, and what a visitor sees from there. Written only by
 * character-sight.ts. */
export const characterSight = table(
  { name: "character_sight" },
  {
    id: t.string().primaryKey(),
    instanceId: t.string(),
    deckId: t.string(),
    /** Revision and checksum of the plan this was worked out for. */
    plan: t.string(),
    /** Rooms (JSON) in which others see this body. Empty between rooms: ask the exact position. */
    roomsJson: t.string(),
    /** Rooms (JSON) from which this body looks. */
    observerJson: t.string(),
    /** For a visitor: the open doors, and the rooms and portals in view while just these are open. */
    openDoors: t.string(),
    visibleRoomsJson: t.string(),
    visiblePortalsJson: t.string(),
    /** Interior doors (JSON) that slide open because this body stands near them (#490).
     * Empty string when automatic doors are tracked per deck in `deck_auto_doors` (#3310). */
    nearDoorsJson: t.string().default("[]"),
  },
);

/** Private (#3310): automatic prefab interior doors currently held open on one deck.
 * Views read this row instead of every crewmate's `character_sight` row; missing or
 * plan-mismatched rows fall back to scanning live positions. */
export const deckAutoDoors = table(
  {
    name: "deck_auto_doors",
    indexes: [
      { accessor: "by_instance", algorithm: "btree", columns: ["instanceId"] },
    ],
  },
  {
    /** Construction deck ID (`construction_deck.id`). */
    id: t.string().primaryKey(),
    instanceId: t.string(),
    /** Revision and checksum of the plan this was worked out for. */
    plan: t.string(),
    /** Sorted `|`-joined character IDs on this deck when computed; any membership change invalidates. */
    membersJson: t.string(),
    /** Sorted JSON array of automatic prefab door IDs held open by bodies on this deck. */
    openDoorsJson: t.string(),
  },
);
