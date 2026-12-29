/**
 * Who holds the pass of a room (#1858, #2544).
 *
 * The readers of a room are in small groups, each with a pass of its own for the same lists. The pass is for
 * the people in the row of the group and counts only while every one of them may still read the room. So
 * whoever leaves, signs out or loses access makes the pass void in the same transaction. Sessions and access
 * are asked of the live rows each time. Where somebody stands is asked of `crew_reader`, which the only writer
 * of `station_sight` keeps in the transaction of the step.
 *
 * Whoever comes joins a row, and the pass stays as it is. After somebody has left, the row starts again
 * with a new number, and with it the pass is a new one. A number is never given out twice.
 *
 * A void pass is dear: until they have the next one, all its readers are told of everybody apart. It is
 * always the same few who come and go, so whoever has just left a room is among such people in the next.
 *
 * The lists tell of the room and of the rooms around it that every reader of the group has in sight, as far
 * as something moves there. A room that one of them loses from sight goes from the row in the transaction
 * of that step, and everybody is told of it apart again. The pass stays: it is a name for the group, not
 * for the rooms.
 */
import {
  table,
  t,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterIdFor } from "./active-character";
import { hasGameReadAccess } from "./game-read-access";
import { matchingSight } from "./station-seen";
import { rowMemory } from "./access-marks";
import { remembers } from "./ship-place";
import { stationStructureOf } from "./station-visit";

type Schema = InferSchema<typeof world>;
type Db = ReducerCtx<Schema>["db"];
type Reads = Pick<ViewCtx<Schema>, "db">;

export const crewPassGroup = table(
  { name: "crew_pass_group" },
  {
    serial: t.u64().primaryKey().autoInc(),
    id: t.string().unique(),
    /** [character, visit, connection] of each reader. */
    membersJson: t.string(),
    /** What the lists tell of. Every reader has all of them in sight now. */
    roomsJson: t.string(),
  },
);
type Member = readonly [
  characterId: string,
  visitId: string,
  connectionId: string,
];

/** The group of each person who reads a room. */
export const crewReader = table(
  { name: "crew_reader" },
  { characterId: t.string().primaryKey(), groupId: t.string() },
);

/** Each group materializes the same list of bodies on every move. Share it more widely
 * among readers who stay. Keep the smaller groups for those who often invalidate a pass. */
const SETTLED = 24,
  RESTLESS = 4;
/** Groups of restless people have numbers from here on. */
const RESTLESS_FROM = 1000;
/** Seconds after which somebody counts as one who stays. */
const SETTLES = 30;
const idOf = (stationId: string, room: string, group: number) =>
  JSON.stringify([stationId, room, group]);
const areaOf = (groupId: string) =>
  JSON.parse(groupId) as [stationId: string, room: string, group: number];

/** Only the fields a pass tests, never the result. These are all watched by
 * access-marks.ts. Position, other rooms in sight and the clock are irrelevant. */
function readerRows(db: Reads["db"], characterId: string) {
  const body = db.character.id.find(characterId);
  if (!body) return;
  const { owner, connected, shipId } = body;
  return {
    owner,
    connected,
    shipId,
    groupId: db.crewReader.characterId.find(characterId)?.groupId,
    visit: db.stationVisit.characterId.find(characterId),
    seen: db.stationSeen.characterId.find(characterId),
    allowed: db.gameReadAccess?.owner.find(owner)?.allowed,
    active: db.activeCharacterSession?.owner.find(owner)?.characterId,
    connections: [...db.authSession.by_owner.filter(owner)]
      .filter((s) => s.game)
      .map((s) => s.connectionId),
  };
}

/** Ask the live owner mark once for all of a reader's rows. Reducers, unmarked
 * readers and older worlds without places still ask for the rows themselves. */
function readersIn(ctx: Reads, groupId: string) {
  const { db } = ctx,
    [stationId, room] = areaOf(groupId),
    station = stationStructureOf(ctx, stationId),
    memory = remembers(db) && rowMemory(db);
  function reader(characterId: string) {
    if (!station?.rooms.has(room)) return;
    const rows = memory
      ? memory.ofCharacter("crew", characterId, (from) =>
          readerRows(from, characterId),
        )
      : readerRows(db, characterId);
    if (
      !rows ||
      rows.groupId !== groupId ||
      rows.shipId !== stationId ||
      !rows.connected
    )
      return;
    const { visit, seen, owner, active, allowed } = rows;
    if (
      visit?.stationId !== stationId ||
      !matchingSight(seen, { station, stationId, deck: visit.deck, visit }) ||
      !(allowed ?? hasGameReadAccess(db, owner)) ||
      (active ?? activeCharacterIdFor(db, owner)) !== characterId
    )
      return;
    return { visitId: visit.visitId, connections: rows.connections };
  }
  function valid([characterId, visitId, connectionId]: Member) {
    const rows = reader(characterId);
    return rows?.visitId === visitId && rows.connections.includes(connectionId);
  }
  function joining(characterId: string): Member[] {
    const rows = reader(characterId);
    return rows
      ? rows.connections.map((id) => [characterId, rows.visitId, id])
      : [];
  }
  return { valid, joining };
}
const same = (a: Member, b: Member) => a.every((value, i) => value === b[i]);
const roomsOf = (row: { roomsJson: string }) =>
  JSON.parse(row.roomsJson) as string[];
const membersOf = (row: { membersJson: string }) =>
  JSON.parse(row.membersJson) as Member[];
export const groupOf = (ctx: Reads, characterId: string) =>
  ctx.db.crewReader?.characterId.find(characterId)?.groupId;
/** The group while its pass counts. */
export function crewGroup(ctx: Reads, groupId: string) {
  const row = ctx.db.crewPassGroup.id.find(groupId);
  if (!row) return;
  const members = membersOf(row);
  return members.every(readersIn(ctx, groupId).valid)
    ? { serial: row.serial, members, rooms: new Set(roomsOf(row)) }
    : undefined;
}

/** Somebody came into the group, left it, or has another session. */
function syncGroup(db: Db, groupId: string, characterId?: string) {
  const table = db.crewPassGroup,
    row = table.id.find(groupId),
    members = row ? membersOf(row) : [],
    read = readersIn({ db }, groupId),
    kept = members.filter(read.valid),
    came = characterId
      ? read
          .joining(characterId)
          .filter((session) => !kept.some((member) => same(member, session)))
      : [];
  if (!came.length && kept.length === members.length) return;
  const [stationId, room] = areaOf(groupId),
    membersJson = JSON.stringify([...kept, ...came]),
    rooms = row ? roomsOf(row) : [room],
    roomsJson = JSON.stringify(
      came.length
        ? without(groupId, rooms, inSight(db, characterId!, stationId))
        : rooms,
    );
  // The number stays only while nobody has left.
  if (row && kept.length === members.length)
    return void table.serial.update({ ...row, membersJson, roomsJson });
  if (row) table.id.delete(groupId);
  if (kept.length + came.length)
    table.insert({ serial: 0n, id: groupId, membersJson, roomsJson });
}
/** The first group with a free place. */
function freeGroup(db: Db, stationId: string, room: string, restless: boolean) {
  const size = restless ? RESTLESS : SETTLED;
  for (let n = restless ? RESTLESS_FROM : 0; ; n++) {
    const id = idOf(stationId, room, n),
      row = db.crewPassGroup.id.find(id);
    if (!row || membersOf(row).length < size) return id;
  }
}
/** Second in which somebody last left a group. Only a hint for the next one: it decides no right. */
const left = new Map<string, number>();
function join(db: Db, characterId: string, stationId: string, room: string) {
  const restless = left.has(characterId),
    groupId = freeGroup(db, stationId, room, restless);
  db.crewReader.insert({ characterId, groupId });
  syncGroup(db, groupId, characterId);
}
function leave(db: Db, characterId: string, groupId: string) {
  db.crewReader.characterId.delete(characterId);
  syncGroup(db, groupId);
}

/** This person stands elsewhere, or has other rooms in sight than before. `stands` is the one room in which
 * others see them, or "". In a doorway they still belong to the room that they came from. */
export function syncCrewReader(
  { db }: { db: Db },
  characterId: string,
  stationId: string,
  stands: string,
  sight: ReadonlySet<string>,
) {
  if (!db.crewReader) return;
  const groupId = groupOf({ db }, characterId);
  if (groupId) {
    const [station, room] = areaOf(groupId);
    if (
      station === stationId &&
      sight.has(room) &&
      (!stands || stands === room)
    )
      return narrowPass(db, groupId, sight);
    left.set(characterId, second);
    leave(db, characterId, groupId);
  }
  if (stands) join(db, characterId, stationId, stands);
}
const inSight = (db: Db, characterId: string, stationId: string) => {
  const row = db.stationSight.characterId.find(characterId);
  return new Set<string>(
    row?.stationId === stationId ? JSON.parse(row.roomsJson) : [],
  );
};
/** Seconds until a room that somebody lost from sight is looked at again. One at the edge of sight would
 * come and go all the time, and each change runs the lists of the whole group. Only a hint. */
const WAIT = 5;
const waits = new Map<string, number>();
let second = 0;
const without = (
  id: string,
  rooms: readonly string[],
  seen: ReadonlySet<string>,
) =>
  rooms.filter((room) => {
    if (seen.has(room)) return true;
    waits.set(id + room, second + WAIT);
    return false;
  });
function narrowPass(db: Db, groupId: string, seen: ReadonlySet<string>) {
  const row = db.crewPassGroup.id.find(groupId);
  if (!row) return;
  const rooms = roomsOf(row),
    left = without(groupId, rooms, seen);
  if (left.length < rooms.length)
    db.crewPassGroup.serial.update({ ...row, roomsJson: JSON.stringify(left) });
}
/** Second from which a pass of restless people has held. Also only a hint. */
const holds = new Map<bigint, number>();
/** Once a second: whoever has stayed for a while goes to the people who stay. */
function settle(db: Db) {
  for (const [id, at] of left) if (at + SETTLES <= second) left.delete(id);
  const serials = new Set<bigint>();
  for (const row of [...db.crewPassGroup.iter()]) {
    const [stationId, room, n] = areaOf(row.id);
    if (n < RESTLESS_FROM) continue;
    serials.add(row.serial);
    if (!holds.has(row.serial)) holds.set(row.serial, second);
    if (holds.get(row.serial)! + SETTLES > second) continue;
    const ids = new Set(membersOf(row).map(([id]) => id));
    for (const id of ids) {
      const reader = db.crewReader.characterId.find(id);
      if (reader?.groupId === row.id) db.crewReader.characterId.delete(id);
    }
    syncGroup(db, row.id);
    for (const id of ids) {
      left.delete(id);
      join(db, id, stationId, room);
    }
  }
  for (const serial of holds.keys())
    if (!serials.has(serial)) holds.delete(serial);
}
/** Once a second: rooms that all readers of a group see by now, and in which somebody is. */
function widenPasses(db: Db) {
  const busy = new Set<string>();
  for (const [key, due] of waits) if (due <= second) waits.delete(key);
  for (const table of [db.crewSpot, db.crewSpotRoom, db.stationDrone])
    for (const { room } of table.iter()) if (room) busy.add(room);
  for (const row of [...db.crewPassGroup.iter()]) {
    const [stationId] = areaOf(row.id),
      sights = membersOf(row).map(([id]) => inSight(db, id, stationId)),
      rooms = roomsOf(row),
      next = [
        ...rooms,
        ...[...busy].filter(
          (room) => !rooms.includes(room) && !waits.has(row.id + room),
        ),
      ].filter((room) => sights.every((seen) => seen.has(room)));
    if (next.join() !== rooms.join())
      db.crewPassGroup.serial.update({
        ...row,
        roomsJson: JSON.stringify(next),
      });
  }
}

const TURNS = 4;
let turn = 0;
/** Sessions, access and connections change without a step. Until this has run, a group with somebody who
 * is gone has no pass, and somebody new is told of each person apart. */
export function stepCrewReaders(ctx: { db: Db }, wholeSecond: boolean) {
  const { db } = ctx;
  if (wholeSecond) {
    second++;
    settle(db);
    widenPasses(db);
  }
  // Whoever walks away is noticed in that transaction. This is for sessions, a few times a second.
  turn = wholeSecond ? 0 : (turn + 1) % TURNS;
  if (turn) return;
  const known = new Set<string>();
  for (const row of [...db.crewPassGroup.iter()]) {
    const members = membersOf(row);
    for (const [characterId, , connectionId] of members)
      known.add(characterId + connectionId);
    if (!members.every(readersIn(ctx, row.id).valid)) syncGroup(db, row.id);
  }
  for (const { characterId, stationId, sharedRoom } of db.stationSeen.iter()) {
    const groupId = groupOf(ctx, characterId);
    if (!groupId && !sharedRoom) continue;
    const body = db.character.id.find(characterId);
    if (!body?.connected) continue;
    for (const session of db.authSession.by_owner.filter(body.owner))
      if (session.game && !known.has(characterId + session.connectionId)) {
        if (groupId) syncGroup(db, groupId, characterId);
        else join(db, characterId, stationId, sharedRoom);
        break;
      }
  }
}
