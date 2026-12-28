import { table, t } from "spacetimedb/server";

const sectorFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  sector: t.u8(),
  chargeHp: t.f64(),
  capacityHp: t.f64(),
  rechargePerS: t.f64(),
  powered: t.bool(),
  rechargeAtMicros: t.u64(),
  updatedMicros: t.u64(),
};
export const shieldSector = table(
  {
    name: "shield_sector",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  { ...sectorFields, delayMicros: t.u64() },
);
export const ownShipShieldsProjection = t.row("ShipShieldStatus", sectorFields);

// Retain only the last contact on each sector. No shooter, mount or grid data.
const impactFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  sector: t.u8(),
  sequence: t.u64(),
  activatedMicros: t.u64(),
  localX: t.f64(),
  localY: t.f64(),
  strength: t.f64(),
  absorbed: t.f64(),
  kind: t.string(),
  offsetM: t.f64(),
};
export const shieldImpact = table(
  {
    name: "shield_impact",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  impactFields,
);
/** Contacts that a command made since the last world step, which tells of them all at once: each one on
 * its own ran the list of everybody within sight again. */
export const shieldImpactDue = table(
  { name: "shield_impact_due" },
  impactFields,
);
export const visibleShieldImpactsProjection = t.row(
  "ShieldImpactStatus",
  impactFields,
);

export const shipDisruption = table(
  {
    name: "ship_disruption",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    key: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    untilMicros: t.u64(),
  },
);
