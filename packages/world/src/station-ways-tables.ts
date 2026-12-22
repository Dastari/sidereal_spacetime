/**
 * Live state of station doors, lifts and scanner gates (#490), keyed by the station
 * and the plan's own ids. A row says when a movement began, so it is written when
 * something changes its mind and not while it moves. No row: a door is shut,
 * unlocked and alone; a gate is open; a lift stands at its home deck. Private;
 * the views send only what stands in a room the person can see.
 */
import { table, t } from "spacetimedb/server";

const byStation = [
  {
    accessor: "by_station" as const,
    algorithm: "btree" as const,
    columns: ["stationId"] as const,
  },
];
const doorColumns = {
  /** `stationId/wayId`. */
  id: t.string().primaryKey(),
  stationId: t.string(),
  /** Plan door id; the second leaves of an airlock add `~b`. */
  wayId: t.string(),
  open: t.bool(),
  /** How far open it was when this movement began, 0..1. */
  fromOpen: t.f64(),
  sinceMicros: t.u64(),
  locked: t.bool(),
  /** Somebody who may not pass stands in front of it. */
  refused: t.bool(),
};
export const stationDoorState = table(
  { name: "station_door_state", public: false, indexes: byStation },
  {
    ...doorColumns,
    /** When the last person left an open door; 0 while somebody is near. */
    clearedMicros: t.u64(),
  },
);
const liftColumns = {
  id: t.string().primaryKey(),
  stationId: t.string(),
  /** Plan link id. */
  liftId: t.string(),
  /** idle | opening | open | closing | moving */
  phase: t.string(),
  sinceMicros: t.u64(),
  fromDeck: t.i32(),
  toDeck: t.i32(),
  goingUp: t.bool(),
  /** One bit for each deck that was asked for; above bit 8 goods errands. */
  calls: t.u32(),
};
export const stationLiftState = table(
  { name: "station_lift_state", public: false, indexes: byStation },
  liftColumns,
);
const gateColumns = {
  id: t.string().primaryKey(),
  stationId: t.string(),
  /** Plan fixture id. */
  gateId: t.string(),
  /** Shut by staff. */
  closed: t.bool(),
  /** ready | scan | refused */
  shows: t.string(),
  sinceMicros: t.u64(),
};
export const stationGateState = table(
  { name: "station_gate_state", public: false, indexes: byStation },
  gateColumns,
);
/** A room where somebody fought a moment ago. Its blast doors stay shut. */
export const stationRoomFight = table(
  { name: "station_room_fight", public: false, indexes: byStation },
  {
    /** `stationId/roomId`. */
    id: t.string().primaryKey(),
    stationId: t.string(),
    roomId: t.string(),
    untilMicros: t.u64(),
  },
);

export const visibleStationDoorProjection = t.row(
  "StationDoorInView",
  doorColumns,
);
export const visibleStationLiftProjection = t.row(
  "StationLiftInView",
  liftColumns,
);
export const visibleStationGateProjection = t.row(
  "StationGateInView",
  gateColumns,
);
