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
  switchedOn: t.bool(),
  mountOnline: t.bool(),
  energyBudgetId: t.string(),
  energyBudgetAvailableJ: t.f64(),
  shotEnergyNeededJ: t.f64(),
  chargeMs: t.u32(),
  holdHeatW: t.f64(),
  chargeStartedMicros: t.u64(),
  chargeReadyMicros: t.u64(),
  chargeExpiresMicros: t.u64(),
  chargeFunded: t.bool(),
  chargeFundedJ: t.f64(),
  /** Bit (group - 1) for groups 1..6: 0 = Alternate even bank next, 1 = odd bank next. */
  altBanksMask: t.u8(),
  /** Bit (group - 1) for groups 1..6: 1 when this mount is the server's last Round robin cursor for that group. */
  rrLastGroupsMask: t.u8(),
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
    deviceId: t.string().default(""),
    requiredJ: t.f64().default(0),
    fundedJ: t.f64().default(0),
    heatFactor: t.f64().default(1),
  },
);

// One-shot buffer for plasma turrets. Device identity prevents a refit inheriting charge.
export const shipWeaponCharge = table(
  { name: "ship_weapon_charge" },
  {
    key: t.string().primaryKey(),
    deviceId: t.string(),
    energyJ: t.f64(),
  },
);

/** Onboard ship computer weapon-group rotation & replay state (private; never client-authored). */
export const shipFireGroupState = table(
  {
    name: "ship_fire_group_state",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    /** `${shipId}/${group}` (group 1..6). */
    key: t.string().primaryKey(),
    shipId: t.string(),
    group: t.u8(),
    mode: t.string(),
    /** Alternate mode bank cursor: 0 = even mounts, 1 = odd mounts in canonical rig order. */
    altBank: t.u8(),
    /** Round-robin last accepted mountId cursor. */
    lastMountId: t.string(),
    /** Timestamp of last accepted turn for held stagger pacing. */
    lastTurnMicros: t.u64(),
    recentRequests: t.array(t.string()),
  },
);
