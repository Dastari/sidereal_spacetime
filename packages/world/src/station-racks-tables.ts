/** Racks and suit stands of a station (#654). Their containers and items are the
 * ordinary inventory rows. */
import { table, t } from "spacetimedb/server";

/** A thing a player hung on a station's rack or put on a stand themselves. It
 * stays there, and only they can take it. */
export const stationRackGuest = table(
  {
    name: "station_rack_guest",
    public: false,
    indexes: [
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
      {
        accessor: "by_container",
        algorithm: "btree",
        columns: ["containerId"],
      },
    ],
  },
  {
    itemId: t.string().primaryKey(),
    characterId: t.string(),
    containerId: t.string(),
  },
);
/** When a rack that was opened gets its own stock again. */
export const stationRackTimer = table(
  { name: "station_rack_timer", public: false },
  {
    scheduledId: t.u64().primaryKey().autoInc(),
    scheduledAt: t.scheduleAt(),
    containerId: t.string().unique(),
  },
);
export const visibleRackSlotProjection = t.row("VisibleRackSlot", {
  id: t.string().primaryKey(),
  /** The furniture, as the station's list names it, or the place aboard a ship. */
  rackId: t.string(),
  slotId: t.string(),
  /** Empty where nothing hangs. */
  definitionId: t.string(),
});
