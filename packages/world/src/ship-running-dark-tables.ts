import { table, t } from "spacetimedb/server";

/** A ship that runs dark, or did so before (wiki `Architecture/Visibility and Interest Management`,
 * "Running dark"). Private. No row: a normal ship. Written only when the state changes: the stored
 * heat at any moment follows from `heat`, `since_micros` and the clock (`darkHeat`). */
export const shipRunningDark = table(
  {
    name: "ship_running_dark",
    indexes: [{ accessor: "by_dark", algorithm: "btree", columns: ["dark"] }],
  },
  {
    shipId: t.string().primaryKey(),
    /** The pilot who switched it on. */
    characterId: t.string(),
    dark: t.bool(),
    /** When `dark` last changed. */
    sinceMicros: t.u64(),
    /** Stored heat at that moment, 0 to 1. */
    heat: t.f64(),
    /** Why it ended, "" while dark: switch | fire | burner | jump | docked | heat | power | helm | destroyed */
    ended: t.string(),
    /** Run Cold (#471) of that pilot when it went dark: 0 none, 1 learned, 2 mastered. */
    skill: t.u8().default(0),
  },
);
export const ownRunningDarkProjection = t.row("RunningDarkReading", {
  shipId: t.string().primaryKey(),
  dark: t.bool(),
  sinceMicros: t.u64(),
  heat: t.f64(),
  ended: t.string(),
  skill: t.u8(),
});
/** Only the ID, and only while the ship is dark: no heat and no times. */
export const visibleRunningDarkProjection = t.row("VisibleRunningDark", {
  shipId: t.string().primaryKey(),
});
