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
 * People on stairs, in lifts, in doorways and in the hangar of a ship have no row here.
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

/** `room` is the one room in which others see this person, or "". */
export function syncCrewSpot(
  db: Partial<Db>,
  body: Body,
  visit: Visit | undefined,
  room: string,
  /** Only the position may have changed, and the world step brings that along. */
  walking = false,
) {
  const table = db.crewSpot;
  if (!table) return;
  const old = table.characterId.find(body.id);
  const drop = () => void (old && table.characterId.delete(body.id));
  if (!visit || !room) return drop();
  const { stationId } = visit;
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
  else if (
    (Object.keys(next) as (keyof Spot)[]).some((key) => next[key] !== old[key])
  )
    table.characterId.update(next);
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
      body.shipId === visit.stationId &&
      !visit.linkId &&
      !visit.hangarId;
    syncCrewSpot(db, body, visit, here ? seen.sharedRoom : "");
  }
}

/** Everybody who stands in this room, as `current_interior_crew` tells of them. */
export function* crewInRoom(
  db: Pick<ViewCtx<InferSchema<typeof world>>["db"], "crewSpot">,
  stationId: string,
  room: string,
) {
  for (const { stationId: _, room: __, ...told } of db.crewSpot.by_room.filter([
    stationId,
    room,
  ]))
    yield { ...told, operatorPoseState: "none", operatorSnapshot: undefined };
}
