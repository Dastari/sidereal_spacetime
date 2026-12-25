import { table, t } from "spacetimedb/server";

// shipReserve remains the capacity authority, including ships deployed before
// typed accounting. These counters identify which rounds to replace.
export const shipAmmoSpent = table(
  {
    name: "ship_ammo_spent",
    indexes: [{ accessor: "by_slot", algorithm: "btree", columns: ["slot"] }],
  },
  {
    key: t.string().primaryKey(),
    slot: t.string(),
    ammoType: t.string(),
    grams: t.u64(),
  },
);
const tubesFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  /** By place in the launcher, the first in the lowest bit. */
  mask: t.u32(),
};
/** The launchers that are not full. */
export const shipLoadedTubes = table(
  {
    name: "ship_loaded_tubes",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  tubesFields,
);
export const loadedTubesProjection = t.row("ShipTubesStatus", tubesFields);
export const shipAmmoTest = table(
  { name: "ship_ammo_test" },
  {
    shipId: t.string().primaryKey(),
    characterId: t.string(),
    enabled: t.bool(),
  },
);
export const rearmProjection = t.row("ShipRearmStatus", {
  shipId: t.string().primaryKey(),
  gunsLeft: t.i32(),
  missilesLeft: t.i32(),
  gunSpares: t.i32(),
  missileSpares: t.i32(),
  /** By item: the rounds aboard that are in no weapon. */
  aboardJson: t.string(),
  credits: t.u64(),
  gunPrice: t.u32(),
  missilePrice: t.u32(),
  /** By item: the rounds that a station would add for that price. */
  gunNeedJson: t.string(),
  missileNeedJson: t.string(),
  unlimited: t.bool(),
  canTest: t.bool(),
});
export const rearmStationProjection = t.row("ShipRearmStation", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  stationName: t.string(),
  /** Whose shelves, and what lies on them for a ship (`SupplyRow`). Empty: it sells without end. */
  planId: t.string(),
  suppliesJson: t.string(),
});
