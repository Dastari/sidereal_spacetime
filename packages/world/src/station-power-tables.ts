/**
 * Live state of a station's power (#490), keyed by the station and the ids of its
 * services list. Written when something changes and not while it runs: charge is
 * `energyJ + rateW * seconds since solvedMicros`. No rows: everything has power.
 * Private; `visible_station_sections` tells people aboard what they can see
 * anyway, `visible_station_batteries` what the lamps of the batteries show, `visible_station_machines` which machines run, `own_station_power` gives staff the figures of the switch panel.
 */
import { table, t } from "spacetimedb/server";

const byStation = [
  {
    accessor: "by_station" as const,
    algorithm: "btree" as const,
    columns: ["stationId"] as const,
  },
];
const totals = {
  stationId: t.string().primaryKey(),
  /** Counts switches and faults; a request names the one it has seen. */
  revision: t.u64(),
  /** industry | combat: the ship's operating modes. */
  mode: t.string(),
  solvedMicros: t.u64(),
  generationW: t.f64(),
  /** What the running reactors could give. */
  availableW: t.f64(),
  demandW: t.f64(),
};
export const stationPower = table(
  { name: "station_power", public: false },
  {
    ...totals,
    /** Plan and services revision that the other rows belong to. */
    services: t.string(),
    /** When a battery will be full or empty. 0: nothing will change by itself. */
    dueMicros: t.u64(),
    /** Coolant goes round, and machines get rid of their heat (#565). */
    cooled: t.bool().default(true),
  },
);
export const stationPowerDevice = table(
  { name: "station_power_device", public: false, indexes: byStation },
  {
    /** `stationId/deviceId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    deviceId: t.string(),
    energyJ: t.f64(),
    /** Joules a second into it, or out of it when negative. */
    rateW: t.f64(),
    running: t.bool(),
    /** Part of its demand that it gets, 0..1. */
    supply: t.f64(),
  },
);
/** Something switched off, cut or destroyed. No row: it is on and whole. */
export const stationPowerFault = table(
  { name: "station_power_fault", public: false, indexes: byStation },
  {
    /** `stationId/kind/targetId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    /** off: equipment or a breaker | cut: a line | broken: equipment */
    kind: t.string(),
    targetId: t.string(),
    sinceMicros: t.u64(),
  },
);
export const stationSectionPower = table(
  { name: "station_section_power", public: false, indexes: byStation },
  {
    /** `stationId/sectionId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    sectionId: t.string(),
    /** mains | low | emergency */
    level: t.string(),
    /** Its doors and lifts have power. */
    motion: t.bool(),
    /** When level or motion changed last. */
    sinceMicros: t.u64(),
    /** Why it is not on mains: breaker | no-feed | shed, or "". */
    reason: t.string(),
    demandW: t.f64(),
    suppliedW: t.f64(),
  },
);

/** Only sections that do not have everything. */
export const visibleStationSectionProjection = t.row("StationSectionInView", {
  sectionId: t.string().primaryKey(),
  stationId: t.string(),
  level: t.string(),
  motion: t.bool(),
  sinceMicros: t.u64(),
});
/** What the lamps of a battery show, for people aboard. Nothing is written while it
 * drains or fills: the charge now is `charge + perSecond * seconds since sinceMicros`. */
export const visibleStationBatteryProjection = t.row("StationBatteryInView", {
  deviceId: t.string().primaryKey(),
  stationId: t.string(),
  /** 0..1 in whole percent. */
  charge: t.f64(),
  /** Part of its capacity a second into it, or out of it when negative. */
  perSecond: t.f64(),
  /** 0 while it neither fills nor drains. */
  sinceMicros: t.u64(),
  /** Neither switched off nor destroyed. */
  working: t.bool(),
});
/** Whether the other machines run, for people aboard: they move and shine by it. */
export const visibleStationMachineProjection = t.row("StationMachineInView", {
  deviceId: t.string().primaryKey(),
  stationId: t.string(),
  /** Switched on, whole, and with power; a reactor gives it. */
  running: t.bool(),
  /** Of a reactor: the part of its power in use, in tenths. */
  load: t.f64(),
});
export const ownStationPowerProjection = t.row("StationPowerStatus", {
  ...totals,
  devices: t.array(
    t.object("StationPowerDeviceReading", {
      id: t.string(),
      energyJ: t.f64(),
      rateW: t.f64(),
      running: t.bool(),
      supply: t.f64(),
    }),
  ),
  sections: t.array(
    t.object("StationPowerSectionReading", {
      id: t.string(),
      level: t.string(),
      reason: t.string(),
      demandW: t.f64(),
      suppliedW: t.f64(),
    }),
  ),
  faults: t.array(
    t.object("StationPowerFaultReading", { kind: t.string(), id: t.string() }),
  ),
});
