/**
 * Who has noticed whom on a station, and its broken cameras (#728). Private:
 * players see their own notices through `own_station_notices`, and the cameras
 * that do not work through `visible_broken_cameras`.
 */
import { table, t } from "spacetimedb/server";

/** Private. A pending transmission is not a case or authority to pursue. */
export const witnessReport = table(
  {
    name: "witness_report",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    stationId: t.string(),
    characterId: t.string(),
    kind: t.string(),
    room: t.string(),
    deck: t.i32(),
    x: t.f64(),
    y: t.f64(),
    eyes: t.string(),
    detail: t.string(),
    due: t.f64(),
    until: t.f64(),
    sent: t.bool(),
  },
);
/**
 * What one group of watchers knows of one person: the drones of an arena, or a
 * station's security. Attention runs on by itself from `atMs`, so a row is
 * written only when its course changes.
 *
 * The group `<stationId>/heard` holds shots that were heard instead (#951): one
 * row for each room, without a person, see station-hearing.ts.
 */
export const stationNotice = table(
  {
    name: "station_notice",
    public: false,
    indexes: [
      { accessor: "by_group", algorithm: "btree", columns: ["groupId"] },
      { accessor: "by_owner", algorithm: "btree", columns: ["owner"] },
    ],
  },
  {
    /** `<groupId>|<characterId>` */
    id: t.string().primaryKey(),
    /** An arena id, `<stationId>/security` or `<stationId>/heard`. */
    groupId: t.string(),
    stationId: t.string(),
    characterId: t.string(),
    owner: t.identity(),
    /** 0..1 at `atMs`. */
    level: t.f64(),
    /** Share a second while seen. */
    rate: t.f64(),
    atMs: t.f64(),
    seen: t.bool(),
    alerted: t.bool(),
    /** Where they were last seen, station frame. */
    x: t.f64(),
    y: t.f64(),
    /** Who sees them best: a drone or a camera. */
    watcherId: t.string(),
    watcherKind: t.string(),
    /** wanted | staff | armed | sneaking, or "" in an arena. */
    reason: t.string(),
  },
);
/** The alarm of a station (#879): where something happened, never who did it. One row while it lasts. */
export const stationAlarm = table(
  { name: "station_alarm", public: false },
  {
    stationId: t.string().primaryKey(),
    deck: t.u32(),
    /** "" between rooms. */
    room: t.string(),
    x: t.f64(),
    y: t.f64(),
    sinceMs: t.f64(),
    untilMs: t.f64(),
  },
);
export const stationAlarmProjection = t.row("OwnStationAlarmRow", {
  stationId: t.string().primaryKey(),
  deck: t.u32(),
  room: t.string(),
  x: t.f64(),
  y: t.f64(),
  sinceMs: t.f64(),
  untilMs: t.f64(),
});
/** Only cameras with damage have a row. */
export const stationCameraFault = table(
  {
    name: "station_camera_fault",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** `<stationId>/<cameraId>` */
    id: t.string().primaryKey(),
    stationId: t.string(),
    cameraId: t.string(),
    health: t.f64(),
    /** Server milliseconds at which it works again; 0 while it only has scratches. */
    brokenUntilMs: t.f64(),
  },
);
/**
 * A camera that looks after somebody instead of swinging (#949). Written when
 * that begins and ends, not while it turns: both sides reckon the angle
 * (`@sidereal/sim/station-cameras`). Private: whom it follows is told only to
 * those who see that person, through `visible_watching_cameras`.
 */
export const stationCameraWatch = table(
  {
    name: "station_camera_watch",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** `<stationId>/<cameraId>` */
    id: t.string().primaryKey(),
    stationId: t.string(),
    cameraId: t.string(),
    deck: t.i32(),
    characterId: t.string(),
    /** Angles from its wall, radians. */
    fromYaw: t.f64(),
    goalYaw: t.f64(),
    atMs: t.f64(),
    seen: t.bool(),
  },
);
export const stationNoticeProjection = t.row("OwnStationNotice", {
  id: t.string().primaryKey(),
  /** arena | security */
  group: t.string(),
  level: t.f64(),
  rate: t.f64(),
  atMs: t.f64(),
  seen: t.bool(),
  alerted: t.bool(),
  /** The camera or drone that sees the player best. */
  watcherId: t.string(),
  watcherKind: t.string(),
  reason: t.string(),
});
export const watchingCameraProjection = t.row("WatchingStationCamera", {
  cameraId: t.string().primaryKey(),
  /** Whom it follows, or "" when the reader does not see them. */
  characterId: t.string(),
  fromYaw: t.f64(),
  goalYaw: t.f64(),
  atMs: t.f64(),
  seen: t.bool(),
});
export const brokenCameraProjection = t.row("BrokenStationCamera", {
  cameraId: t.string().primaryKey(),
});
