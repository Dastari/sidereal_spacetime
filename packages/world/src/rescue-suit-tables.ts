import { table, t } from "spacetimedb/server";

/** Private: who wears a rescue suit, and aboard which ship. It is a state and no item, so nobody can
 * sell or keep it. Written by a respawn and by the way from a station, ended by the world step. */
export const rescueSuit = table(
  { name: "rescue_suit", public: false },
  { characterId: t.string().primaryKey(), shipId: t.string() },
);
export const ownRescueSuitProjection = t.row("RescueSuitReading", {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
});
