/**
 * Camera pictures on screens (#1761). Private: a player learns only of the
 * pictures on the screens they stand at, through `own_screen_feeds`, and of the
 * people on those through `visible_screen_people` and `visible_screen_looks`.
 */
import { table, t } from "spacetimedb/server";

/** Which camera somebody has put on a part of a screen. No row: the one it came with. */
export const stationScreenPick = table(
  {
    name: "station_screen_pick",
    public: false,
    indexes: [
      { accessor: "by_station", algorithm: "btree", columns: ["stationId"] },
    ],
  },
  {
    /** `<stationId>/<screenId>/<slot>` */
    id: t.string().primaryKey(),
    stationId: t.string(),
    screenId: t.string(),
    slot: t.i32(),
    cameraId: t.string(),
    /** A screen that goes through its cameras goes on some time after this. */
    chosenMicros: t.i64(),
  },
);
/**
 * What somebody watches now. One row while they stand at a screen that works,
 * written by the world step and only when it changes (screen-feeds.ts), so the
 * views that ask it do not run again with every step they walk.
 */
export const stationScreenWatch = table(
  { name: "station_screen_watch", public: false },
  {
    characterId: t.string().primaryKey(),
    owner: t.identity(),
    stationId: t.string(),
    /** `ScreenFeedRow[]` */
    feedsJson: t.string(),
    /** Rooms of the cameras that work, sorted. */
    rooms: t.array(t.string()),
    /** Who stands in one of these rooms, sorted. */
    people: t.array(t.string()),
  },
);

export const screenFeedProjection = t.row("OwnScreenFeed", {
  /** `<screenId>/<slot>` */
  id: t.string().primaryKey(),
  screenId: t.string(),
  slot: t.i32(),
  cameraId: t.string(),
  /** live | no-signal */
  state: t.string(),
});
/** Where somebody stands whom only a camera sees. No name: a camera knows none. */
export const screenPersonProjection = t.row("ScreenPerson", {
  characterId: t.string().primaryKey(),
  x: t.f64(),
  y: t.f64(),
  elevationM: t.f64(),
  sprinting: t.bool(),
  crouched: t.bool(),
});
