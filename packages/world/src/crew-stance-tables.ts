import { table, t } from "spacetimedb/server";

/**
 * Private (#714, #715): who is crouched, and the latest way of a body over an obstacle. There is a
 * row only for somebody who crouches or has just gone over something. Written by crew-stance.ts at
 * the key press, never while it lasts.
 */
export const crewStance = table(
  {
    name: "crew_stance",
    public: false,
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    characterId: t.string().primaryKey(),
    /** Ship or station the body was on when this was written. */
    shipId: t.string(),
    crouched: t.bool(),
    /** When it set off over the obstacle, or 0. The rest is `Vault` of @sidereal/sim/vault. */
    vaultMicros: t.u64(),
    fromX: t.f64(),
    fromY: t.f64(),
    toX: t.f64(),
    toY: t.f64(),
    nearM: t.f64(),
    farM: t.f64(),
    heightM: t.f64(),
    highNearM: t.f64(),
    highFarM: t.f64(),
    quick: t.bool(),
  },
);
