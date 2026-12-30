/**
 * What others are told of a person who stands in one room of a station, ready to be read (#1858).
 *
 * The lists of who stands where asked five rows about each person, for each reader and after every
 * step or turn of anybody. This table holds the finished row, sorted by room. A list reads the rows
 * of its rooms and nothing else.
 *
 * Who is in which room changes in the transaction of the step, the door or the lift, together with
 * `station_seen`. A position is brought along by the world step, 20 times a second. So the turn of
 * one walker between two steps does not run the lists of everybody who sees them.
 *
 * It decides nothing. Who may read a room is asked elsewhere (crew-passes.ts, station-visit.ts).
 * People in the hangar of a ship and in a cabin that nobody looks into have no row here.
 */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type { Infer } from "spacetimedb/server";
import type world from "./index";
import { stationDeckId } from "@sidereal/sim/station-structure";
import type { stationPeople } from "./station-visit";
import { transactionMicros } from "./access-marks";
import { remembers } from "./ship-place";
import { noteChange, sharedRows } from "./view-marks";

export const crewSpot = table(
  {
    name: "crew_spot",
    indexes: [
      {
        accessor: "by_room",
        algorithm: "btree",
        columns: ["stationId", "room"],
      },
    ],
  },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    room: t.string(),
    name: t.string(),
    shipId: t.string(),
    deckId: t.string(),
    visitId: t.string(),
    locationRevision: t.string(),
    localX: t.f64(),
    localY: t.f64(),
    standingElevationM: t.f64(),
    connected: t.bool(),
    sprinting: t.bool(),
    dead: t.bool(),
  },
);
/** Whoever is seen from more than one room or stands in none: in a doorway, on a stair, in a cabin. Their
 * `crew_spot` names no room, and one row here stands for each room from which they are seen. */
export const crewSpotRoom = table(
  {
    name: "crew_spot_room",
    indexes: [
      {
        accessor: "by_room",
        algorithm: "btree",
        columns: ["stationId", "room"],
      },
      {
        accessor: "by_character",
        algorithm: "btree",
        columns: ["characterId"],
      },
    ],
  },
  {
    id: t.string().primaryKey(),
    characterId: t.string(),
    stationId: t.string(),
    room: t.string(),
  },
);
type Spot = Infer<typeof crewSpot.rowType>;
type Db = ReducerCtx<InferSchema<typeof world>>["db"];
type Body = NonNullable<ReturnType<Db["character"]["id"]["find"]>>;
type Visit = NonNullable<ReturnType<Db["stationVisit"]["characterId"]["find"]>>;

type Person =
  ReturnType<typeof stationPeople> extends Generator<infer P> ? P : never;
/** One body on a station in the shape the crew views use. */
export const personOf = (stationId: string, { body, visit, deck }: Person) => ({
  body,
  location: {
    characterId: body.id,
    visitId: visit.visitId,
    instanceId: stationId,
    deckId: stationDeckId(stationId, deck, visit.hangarId),
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    revision: visit.revision,
  },
  standingElevationM: visit.z,
});
/** What `current_interior_crew` tells of one body. */
export function crewRow(
  { db }: Pick<ViewCtx<InferSchema<typeof world>>, "db">,
  {
    body,
    location,
    standingElevationM,
  }: {
    body: Body;
    location: { deckId: string; visitId: string; revision: bigint };
    standingElevationM: number;
  },
) {
  const state = db.characterVitals.characterId.find(body.id)?.state;
  return {
    characterId: body.id,
    name: body.name,
    shipId: body.shipId,
    deckId: location.deckId,
    visitId: location.visitId,
    locationRevision: location.revision.toString(),
    localX: body.localX,
    localY: body.localY,
    standingElevationM,
    connected: body.connected,
    sprinting: body.sprinting,
    dead: state === "dead" || state === "downed",
    operatorPoseState: "none",
    operatorSnapshot: undefined,
  };
}

const linkId = (characterId: string, room: string) => characterId + "|" + room;
function syncRooms(
  db: Partial<Db>,
  characterId: string,
  stationId: string,
  rooms: readonly string[],
) {
  const table = db.crewSpotRoom;
  if (!table) return;
  const kept = new Set<string>();
  for (const row of [...table.by_character.filter(characterId)])
    if (row.stationId === stationId && rooms.includes(row.room))
      kept.add(row.room);
    else table.id.delete(row.id);
  for (const room of new Set(rooms))
    if (!kept.has(room))
      table.insert({
        id: linkId(characterId, room),
        characterId,
        stationId,
        room,
      });
}
// The readers of a crowded room have several passes. They can share the
// positions after each has checked its own pass. Doorways and stairs have
// no single room and their rows are always read directly.
const roomTopic = (stationId: string, room: string) =>
  "crew-room|" + JSON.stringify([stationId, room]);
function changed(db: Partial<Db>, spot: Spot) {
  if (spot.room)
    noteChange(db, roomTopic(spot.stationId, spot.room), transactionMicros());
}
export function forgetCrewSpot(db: Partial<Db>, characterId: string) {
  const old = db.crewSpot?.characterId.find(characterId);
  if (old) {
    db.crewSpot!.characterId.delete(characterId);
    changed(db, old);
  }
  syncRooms(db, characterId, "", []);
}

/** `room` is the one room in which others see this person, or "". Then `rooms` are all from which
 * they are seen. */
export function syncCrewSpot(
  db: Partial<Db>,
  body: Body,
  visit: Visit | undefined,
  room: string,
  rooms: readonly string[],
  /** Only the position may have changed, and the world step brings that along. */
  walking = false,
) {
  const table = db.crewSpot;
  if (!table) return;
  if (!visit || visit.hangarId || !(room || rooms.length))
    return forgetCrewSpot(db, body.id);
  const old = table.characterId.find(body.id),
    { stationId } = visit;
  if (walking && room && old?.room === room && old.stationId === stationId)
    return;
  if (!room || old?.room !== room || old.stationId !== stationId)
    syncRooms(db, body.id, stationId, room ? [] : rooms);
  if (walking && old?.room === room && old.stationId === stationId) return;
  const {
    operatorPoseState: _,
    operatorSnapshot: __,
    ...told
  } = crewRow(
    { db: db as Db },
    personOf(stationId, {
      body,
      visit,
      deck: visit.deck,
      x: body.localX,
      y: body.localY,
    }),
  );
  const next: Spot = { ...told, stationId, room };
  if (!old) table.insert(next);
  else {
    if (
      (Object.keys(next) as (keyof Spot)[]).every(
        (key) => next[key] === old[key],
      )
    )
      return;
    table.characterId.update(next);
    if (old.stationId !== stationId || old.room !== room) changed(db, old);
  }
  changed(db, next);
}

/** World step, after everybody has walked. */
export function stepCrewSpots({ db }: { db: Db }) {
  for (const visit of db.stationVisit.iter()) {
    const seen = db.stationSeen.characterId.find(visit.characterId),
      body = seen && db.character.id.find(visit.characterId);
    if (!body) continue;
    const here =
      seen.stationId === visit.stationId &&
      seen.deck === visit.deck &&
      body.shipId === visit.stationId;
    syncCrewSpot(
      db,
      body,
      visit,
      here ? seen.sharedRoom : "",
      here
        ? seen.sharedRoom
          ? []
          : (JSON.parse(seen.seenRoomsJson) as string[])
        : [],
    );
  }
}

type View = Pick<
  ViewCtx<InferSchema<typeof world>>["db"],
  "crewSpot" | "crewSpotRoom" | "stationSeen"
>;
/** `crew_spot` as `current_interior_crew` tells it. */
const toldOf = ({ stationId: _, room: __, ...told }: Spot) => ({
  ...told,
  operatorPoseState: "none",
  operatorSnapshot: undefined,
});
/** Everybody who stands in this room alone, as `current_interior_crew` tells of them. */
export function crewInRoom(
  db: Pick<View, "crewSpot">,
  stationId: string,
  room: string,
) {
  const rows = () => db.crewSpot.by_room.filter([stationId, room]);
  if (!room || !remembers(db)) return Array.from(rows(), toldOf);
  // The projection is flat. Each view builds its own list from the same
  // immutable rows, so one reader cannot change what the next sees.
  return sharedRows(db, roomTopic(stationId, room), () =>
    Object.freeze(Array.from(rows(), (spot) => Object.freeze(toldOf(spot)))),
  );
}
type Rooms = Iterable<string>;
/** Those in no single room who are seen from one of these: in doorways and on stairs. */
function betweenRooms(db: View, stationId: string, rooms: Rooms) {
  const found = new Set<string>();
  for (const room of rooms)
    for (const row of db.crewSpotRoom.by_room.filter([stationId, room]))
      found.add(row.characterId);
  return found;
}
/** Everybody who is seen from one of these rooms. */
export function crewSeenFrom(db: View, stationId: string, rooms: Rooms) {
  const out = [];
  for (const room of rooms) out.push(...crewInRoom(db, stationId, room));
  for (const characterId of betweenRooms(db, stationId, rooms)) {
    const spot = db.crewSpot.characterId.find(characterId);
    if (spot) out.push(toldOf(spot));
  }
  return out;
}
/** The same people without where they stand: whoever asks does not run when they walk. */
export function idsSeenFrom(db: View, stationId: string, rooms: Rooms) {
  const out = [];
  for (const room of rooms)
    for (const row of db.stationSeen.by_shared.filter([stationId, room]))
      out.push(row.characterId);
  return [...out, ...betweenRooms(db, stationId, rooms)];
}
export const isSeenFrom = (
  db: Pick<View, "crewSpotRoom">,
  characterId: string,
  rooms: Rooms,
) =>
  [...rooms].some((room) => db.crewSpotRoom.id.find(linkId(characterId, room)));
