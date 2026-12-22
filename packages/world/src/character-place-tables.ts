import { table, t } from "spacetimedb/server";

/** Private (#498): who and where a character is, without the exact position. Written only by
 * character-place.ts. */
export const characterPlace = table(
  {
    name: "character_place",
    indexes: [
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    owner: t.identity(),
    name: t.string(),
    shipId: t.string(),
    connected: t.bool(),
    /** The stored position is a real one. Views leave out a body without one. */
    placed: t.bool(),
  },
);
