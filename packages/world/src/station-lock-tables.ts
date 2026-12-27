import { table, t } from "spacetimedb/server";

// Never project a credential, challenge or container through a lock.
export const accessCard = table(
  { name: "access_card" },
  {
    itemId: t.string().primaryKey(),
    target: t.string(),
    until: t.u64(),
  },
);
export const accessPass = table(
  { name: "access_pass" },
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
export const lockPanel = t.row("LockPanel", {
  target: t.string().primaryKey(),
  label: t.string(),
  grade: t.u8(),
  status: t.string(),
  actions: t.array(t.string()),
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
  { id: t.string().primaryKey() },
);
