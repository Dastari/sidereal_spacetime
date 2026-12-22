import { table, t } from "spacetimedb/server";
/** Present only while a coasting hull's or rock's motion row is older than the last physics
 * step. `step` counts the physics steps that row already contains; `serverTick` is its tick,
 * so a motion row written by anything else ends the wait. Private, server bookkeeping. */
export const worldDrift = table(
  { name: "world_drift" },
  {
    id: t.string().primaryKey(),
    step: t.u32(),
    serverTick: t.u64(),
  },
);
