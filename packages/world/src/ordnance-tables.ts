import { table, t } from "spacetimedb/server";

const common = {
  id: t.string().primaryKey(),
  shipId: t.string(),
  mountId: t.string(),
  sequence: t.u64(),
  systemId: t.string(),
  x: t.f64(),
  y: t.f64(),
  payload: t.string(),
};
const flightFields = {
  ...common,
  component: t.string(),
  variant: t.string(),
  vx: t.f64(),
  vy: t.f64(),
  launchedMicros: t.u64(),
  updatedMicros: t.u64(),
};
const impactFields = {
  ...common,
  radiusM: t.f64(),
  hit: t.bool(),
  impactMicros: t.u64(),
};

const flightRow = {
  ...flightFields,
  targetShipId: t.string(),
  damage: t.f64(),
  radiusM: t.f64(),
  travelM: t.f64(),
  rangeM: t.f64(),
  aimM: t.f64().default(0),
  aimX: t.f64().default(0),
  aimY: t.f64().default(0),
};

export const shipMissileFlight = table(
  {
    name: "ship_missile_flight",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
      {
        accessor: "by_target_ship",
        algorithm: "btree",
        columns: ["targetShipId"],
      },
    ],
  },
  flightRow,
);
/** Launched since the last world step, which sets them flying: a launch on its own ran the list of
 * everybody in the system again. */
export const shipMissileDue = table({ name: "ship_missile_due" }, flightRow);
export const shipOrdnanceImpact = table(
  {
    name: "ship_ordnance_impact",
    indexes: [
      { accessor: "by_system", algorithm: "btree", columns: ["systemId"] },
    ],
  },
  impactFields,
);
export const missileFlightProjection = t.row(
  "MissileFlightStatus",
  flightFields,
);
export const ordnanceImpactProjection = t.row(
  "OrdnanceImpactStatus",
  impactFields,
);
export const incomingMissileProjection = t.row("IncomingMissileStatus", {
  shipId: t.string().primaryKey(),
  count: t.u32(),
});
