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
    /** Interior doors (JSON) that slide open because this body stands near them (#490). */
    nearDoorsJson: t.string().default("[]"),
  },
);
