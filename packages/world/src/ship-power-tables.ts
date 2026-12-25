import { table, t } from "spacetimedb/server";
/** Persistent installed identity and energy. Never public; filtered actor views only. */
export const shipPowerDevice = table(
  {
    name: "ship_power_device",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    mountId: t.string(),
    definition: t.string(),
    energyJ: t.f64(),
    running: t.bool(),
    issuedMicros: t.u64(),
  },
);
/** Permanent installation/migration marker, independent of the derived solver state.
 * `lastSolvedTick` is written when a solved row is dropped. While the ship has a
 * `ship_power_state` row, its last solve is the fleet solve (`fleetSolve`). */
export const shipPowerInstallation = table(
  { name: "ship_power_installation" },
  {
    shipId: t.string().primaryKey(),
    initializedMicros: t.u64(),
    policy: t.string(),
    lastSolvedTick: t.u64(),
  },
);
/** Module's first runtime activation boundary. Survives deploy and restart.
 * While admission is valid every world step solves the whole admitted fleet, so the last
 * solve is the last step (`world_step.last`) and this row is not written. `lastTick`
 * and `solvedMicros` hold the last solve only when that is not so: admission is invalid, a
 * tick was stepped twice, or the clock ran backwards. Read both through `fleetSolve`. */
export const shipPowerClock = table(
  { name: "ship_power_clock" },
  {
    id: t.u32().primaryKey(),
    legacyCutoffMicros: t.u64(),
    lastTick: t.u64(),
    admissionValid: t.bool(),
    solvedMicros: t.u64().default(0n),
  },
);
/** Last fixed-step solve that changed the grid: what is supplied, dark or short. `tick` and
 * `solvedMicros` belong to that change, and so do the totals and `networksJson`. Read it through
 * `currentShipPower`, which supplies the totals and the time of the last solve (#558). */
export const shipPowerState = table(
  { name: "ship_power_state" },
  {
    shipId: t.string().primaryKey(),
    instanceRevision: t.u64(),
    inputHash: t.string(),
    tick: t.u64(),
    solvedMicros: t.u64(),
    energyJ: t.f64(),
    generationW: t.f64(),
    demandW: t.f64(),
    brownout: t.bool(),
    corePowered: t.bool(),
    supplyJson: t.string(),
    networksJson: t.string(),
  },
);

/** One reservoir per installed tank UUID. Compiling a ship cannot refill it. What is in it now is in
 * `ship_running`: read it with `tanksOf` (#558). */
export const shipPropellant = table(
  {
    name: "ship_propellant",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    id: t.string().primaryKey(),
    shipId: t.string(),
    capacityL: t.f64(),
    remainingL: t.f64(),
  },
);

/** Somebody holds the starting handle of a reactor (#1220). Gone when it runs, or when they let go. */
export const shipReactorStart = table(
  {
    name: "ship_reactor_start",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    deviceId: t.string().primaryKey(),
    shipId: t.string(),
    characterId: t.string(),
    startedMicros: t.u64(),
  },
);

/** Physical selector state belongs to the installation, not the equipment socket.
 * No row means a normally closed circuit until its first manual operation. */
export const shipDeviceSwitch = table(
  {
    name: "ship_device_switch",
    indexes: [{ accessor: "by_ship", algorithm: "btree", columns: ["shipId"] }],
  },
  {
    deviceId: t.string().primaryKey(),
    shipId: t.string(),
    enabled: t.bool(),
    revision: t.u64(),
  },
);
