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
  credits: t.u64(),
  gunPrice: t.u32(),
  missilePrice: t.u32(),
  unlimited: t.bool(),
  canTest: t.bool(),
});
export const rearmStationProjection = t.row("ShipRearmStation", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  stationName: t.string(),
});
