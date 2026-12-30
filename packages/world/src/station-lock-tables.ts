import { table, t } from "spacetimedb/server";

// Only a learned hint is visible to the active character. Card records,
// challenge schedules and containers never leave these private tables.
export const accessCard = table(
  { name: "access_card" },
  {
    itemId: t.string().primaryKey(),
    target: t.string(),
    until: t.u64(),
  },
);
export const accessPass = table(
  {
    name: "access_pass",
    indexes: [
      { accessor: "by_expiry", algorithm: "btree", columns: ["until"] },
    ],
  },
  {
    id: t.string().primaryKey(),
    source: t.string(),
    until: t.u64(),
  },
);
export const propertyLock = table(
  { name: "property_lock" },
  {
    id: t.string().primaryKey(),
    mode: t.string(),
    grade: t.u8(),
  },
);
const lockAdvice = t.object("LockAdvice", {
  action: t.string(),
  enabled: t.bool(),
  detail: t.string(),
  warning: t.string(),
  requirement: t.string(),
});
// A short-lived selection. The view never observes a walking character.
export const lockFocus = table(
  { name: "lock_focus" },
  {
    characterId: t.string().primaryKey(),
    localId: t.string(),
    target: t.string(),
    label: t.string(),
    grade: t.u8(),
    status: t.string(),
    actions: t.array(t.string()),
    advice: t.array(lockAdvice).default([]),
    // The reader holds a reference to a carried item. Never project its id.
    readerItemId: t.string().default(""),
  },
);
export const lockPanel = t.row("LockPanel", {
  target: t.string().primaryKey(),
  label: t.string(),
  grade: t.u8(),
  status: t.string(),
  actions: t.array(t.string()),
  advice: t.array(lockAdvice),
});

export const lockWork = table(
  {
    name: "lock_work",
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    target: t.string(),
    tool: t.string(),
    action: t.string(),
    phase: t.string(),
    step: t.u8(),
    steps: t.u8(),
    started: t.f64(),
    due: t.f64(),
  },
);
export const lockWear = table(
  { name: "lock_wear" },
  { itemId: t.string().primaryKey(), uses: t.u32() },
);
export const brokenLock = table(
  { name: "broken_lock" },
  { id: t.string().primaryKey(), sinceMicros: t.u64().default(0n) },
);
export const lockRestock = table(
  { name: "lock_restock" },
  {
    containerId: t.string().primaryKey(),
    stationId: t.string(),
    stock: t.string(),
    sinceMicros: t.u64(),
  },
);

const byStation = [
  {
    accessor: "by_station" as const,
    algorithm: "btree" as const,
    columns: ["stationId"] as ["stationId"],
  },
];
export const lockSession = table(
  { name: "lock_session", indexes: byStation },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    target: t.string(),
    message: t.string(),
    until: t.u64(),
  },
);
export const lockCircuit = table(
  { name: "lock_circuit", indexes: byStation },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    kind: t.string(),
    localId: t.string(),
    until: t.u64(),
    sinceMicros: t.u64(),
  },
);

export const areaWarning = table(
  { name: "area_warning", indexes: byStation },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    room: t.string(),
    stage: t.string(),
    message: t.string(),
    until: t.f64(),
    forget: t.f64(),
  },
);
export const stationStanding = table(
  { name: "station_standing" },
  {
    id: t.string().primaryKey(),
    value: t.i32(),
    sinceMicros: t.u64().default(0n),
  },
);
export const lockTaking = table(
  {
    name: "lock_taking",
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    itemId: t.string().primaryKey(),
    stationId: t.string(),
    characterId: t.string(),
    containerId: t.string(),
    until: t.u64(),
  },
);
