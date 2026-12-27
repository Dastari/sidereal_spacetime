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
