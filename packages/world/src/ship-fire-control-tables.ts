import { table, t } from "spacetimedb/server";

const lockFields = {
  shipId: t.string().primaryKey(),
  targetShipId: t.string(),
  variant: t.string(),
  acquiredMicros: t.u64(),
  readyMicros: t.u64(),
  expiresMicros: t.u64(),
  ready: t.bool(),
};
export const shipMissileLock = table(
  {
    name: "ship_missile_lock",
    indexes: [
      { accessor: "by_due", algorithm: "btree", columns: ["dueMicros"] },
    ],
  },
  {
    ...lockFields,
    pilotId: t.string(),
    connection: t.string(),
    dueMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);
export const missileLockProjection = t.row("MissileLockStatus", lockFields);

export const shipWeaponProjection = t.row("ShipWeaponStatus", {
  mountId: t.string().primaryKey(),
  shipId: t.string(),
  component: t.string(),
  powered: t.bool(),
  ammoLeft: t.i32(),
  ammoCapacity: t.i32(),
  unlimited: t.bool(),
  lastFiredMicros: t.u64(),
  mode: t.string(),
  barrelCount: t.u8(),
  cooldownMs: t.u32(),
  nextFireMicros: t.u64(),
  heatJ: t.f64(),
  heatCapacityJ: t.f64(),
  heatPerShotJ: t.f64(),
  coolingW: t.f64(),
  energyPerShotJ: t.f64(),
  roundsPerShot: t.u32(),
  damagePerShot: t.f64(),
});

export const barrelFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  sequence: t.u64(),
  component: t.string(),
  barrelMask: t.u8(),
};
export const shipBarrelProjection = t.row("ShipBarrelStatus", barrelFields);
export const shipWeaponCycle = table(
  {
    name: "ship_weapon_cycle",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    ...barrelFields,
    mode: t.string(),
    nextBarrel: t.u8(),
    nextFireMicros: t.u64(),
    heatJ: t.f64(),
    updatedMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);

// A public row is shown only while its bank is charging or held. Inactive rows
// keep bounded receipts, so a late replay cannot start another charge.
const railChargeFields = {
  key: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  component: t.string(),
  /** Sequence of the discharge this charge will become. */
  sequence: t.u64(),
  localHeading: t.f64(),
  startedMicros: t.u64(),
  readyMicros: t.u64(),
};
export const railChargeProjection = t.row(
  "ShipRailChargeStatus",
  railChargeFields,
);
export const shipRailCharge = table(
  {
    name: "ship_rail_charge",
    indexes: [
      { accessor: "by_ship", algorithm: "btree", columns: ["shipId"] },
      { accessor: "by_due", algorithm: "btree", columns: ["dueMicros"] },
    ],
  },
  {
    ...railChargeFields,
    active: t.bool(),
    /** Helm occupant at the start. Empty for an unmanned platform. */
    pilotId: t.string(),
    expiresMicros: t.u64(),
    dueMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);

// One-shot buffer for lasers, railguns and plasma. Device identity prevents a refit inheriting charge.
export const shipWeaponCharge = table(
  { name: "ship_weapon_charge" },
  {
    key: t.string().primaryKey(),
    deviceId: t.string(),
    energyJ: t.f64(),
  },
);
