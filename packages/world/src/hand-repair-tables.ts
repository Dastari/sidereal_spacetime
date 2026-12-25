import { table, t } from "spacetimedb/server";
/** Private (#422): repairs by hand that are going on. A row exists only while somebody works. */
export const handRepair = table(
  { name: "hand_repair" },
  {
    characterId: t.string().primaryKey(),
    shipId: t.string(),
    /** `mount:<id>`, or the id of a damaged hull cell. */
    targetId: t.string(),
    /** Patch kits that the end of the work takes; 0 is an emergency patch. */
    kits: t.u32(),
    /** The person may take kits from the ship's stores. */
    shipStock: t.bool(),
    startedMicros: t.u64(),
    finishMicros: t.u64(),
    /** Where the person stands, in the frame of the ship. */
    x: t.f64(),
    y: t.f64(),
  },
);
/** Private (#422): how a person's last repair ended. */
export const handRepairEnd = table(
  { name: "hand_repair_end" },
  {
    characterId: t.string().primaryKey(),
    /** Rises by one with each end. */
    sequence: t.u64(),
    endedMicros: t.u64(),
    outcome: t.string(),
    targetId: t.string(),
    kits: t.u32(),
  },
);
