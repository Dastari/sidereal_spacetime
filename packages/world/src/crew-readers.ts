/**
 * Who holds the pass of a room (#1858, #2544).
 *
 * The readers of a room are six groups, each with a pass of its own for the same lists. The pass is for the
 * people in the row of the group and counts only while every one of them may still read the room. That is
 * asked of the live rows each time, never of this table. So whoever leaves, signs out or loses access makes
 * the pass void in the same transaction, also when nobody has told this file.
 *
 * Whoever comes joins the row, and the pass stays as it is. After somebody has left, the row starts again
 * with a new number, and with it the pass is a new one. A number is never given out twice.
 *
 * The lists tell of the room and of the rooms around it that every reader of the group has in sight, as far
 * as something moves there. A room that one of them loses from sight goes from the row in the transaction
 * of that step, and everybody is told of it apart again (`narrowPass`, from the only writer of
 * `station_sight`). The pass stays: it is a name for the group, not for the rooms.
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
import { stationSeenAt } from "./station-seen";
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

/** Whoever leaves makes the pass of all its readers void, and until they have the next one each of them is
 * told of everybody apart. In a full hall that happens every second. */
const GROUPS = 6;
export function groupOf(characterId: string) {
  let sum = 0;
  for (let i = 0; i < characterId.length; i++)
    sum = (sum * 31 + characterId.charCodeAt(i)) % 65_521;
  return sum % GROUPS;
}
const idOf = (stationId: string, room: string, group: number) =>
  JSON.stringify([stationId, room, group]);

/** The game sessions with which this person reads the room now. */
function sessionsIn(
  ctx: Reads,
  characterId: string,
  stationId: string,
  room: string,
): Member[] {
  const { db } = ctx,
    visit = db.stationVisit.characterId.find(characterId);
  if (visit?.stationId !== stationId) return [];
  const body = db.character.id.find(characterId);
  if (body?.shipId !== stationId || !body.connected) return [];
  const station = stationStructureOf(ctx, stationId);
  if (
    !station?.rooms.has(room) ||
    stationSeenAt(ctx, { station, stationId, deck: visit.deck, visit })
      ?.sharedRoom !== room ||
    !hasGameReadAccess(db, body.owner) ||
    activeCharacterIdFor(db, body.owner) !== characterId
  )
    return [];
  return [...db.authSession.by_owner.filter(body.owner)].flatMap((session) =>
    session.game ? [[characterId, visit.visitId, session.connectionId]] : [],
  );
}
const same = (a: Member, b: Member) => a.every((value, i) => value === b[i]);
const roomsOf = (row: { roomsJson: string }) =>
  JSON.parse(row.roomsJson) as string[];
const membersOf = (row: { membersJson: string }) =>
  JSON.parse(row.membersJson) as Member[];
/** Those of the row who may still read the room. */
function lasting(
  ctx: Reads,
  members: readonly Member[],
  stationId: string,
  room: string,
) {
  const sessions = new Map<string, Member[]>();
  return members.filter((member) => {
    let now = sessions.get(member[0]);
    if (!now)
      sessions.set(
        member[0],
        (now = sessionsIn(ctx, member[0], stationId, room)),
      );
    return now.some((session) => same(session, member));
  });
}
/** The group while its pass counts. */
export function crewGroup(
  ctx: Reads,
  stationId: string,
  room: string,
  group: number,
) {
  const row = ctx.db.crewPassGroup.id.find(idOf(stationId, room, group));
  if (!row) return;
  const members = membersOf(row);
  return lasting(ctx, members, stationId, room).length === members.length
    ? { serial: row.serial, members, rooms: new Set(roomsOf(row)) }
    : undefined;
}

/** This person came into the room, left it, or has another session. */
export function syncCrewReader(
  { db }: { db: Db },
  characterId: string,
  stationId: string,
  room: string,
) {
  const table = db.crewPassGroup;
  if (!table) return;
  const id = idOf(stationId, room, groupOf(characterId)),
    row = table.id.find(id),
    members = row ? membersOf(row) : [],
    kept = lasting({ db }, members, stationId, room),
    came = sessionsIn({ db }, characterId, stationId, room).filter(
      (session) => !kept.some((member) => same(member, session)),
    );
  if (!came.length && row && kept.length === members.length) return;
  const membersJson = JSON.stringify([...kept, ...came]),
    rooms = row ? roomsOf(row) : [room],
    roomsJson = JSON.stringify(
      came.length
        ? without(id, rooms, inSight(db, characterId, stationId))
        : rooms,
    );
  // The number stays only while nobody has left.
  if (row && kept.length === members.length)
    return void table.serial.update({ ...row, membersJson, roomsJson });
  if (row) table.id.delete(id);
  if (kept.length + came.length)
    table.insert({ serial: 0n, id, membersJson, roomsJson });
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
/** This reader has other rooms in sight than before. */
export function narrowPass(
  { db }: { db: Db },
  characterId: string,
  stationId: string,
  room: string,
  seen: ReadonlySet<string>,
) {
  const id = idOf(stationId, room, groupOf(characterId)),
    row = db.crewPassGroup?.id.find(id);
  if (!row) return;
  const rooms = roomsOf(row),
    left = without(id, rooms, seen);
  if (left.length < rooms.length)
    db.crewPassGroup.serial.update({ ...row, roomsJson: JSON.stringify(left) });
}
/** Once a second: rooms that all readers of a group see by now, and in which somebody is. */
function widenPasses(ctx: { db: Db }) {
  const { db } = ctx,
    busy = new Set<string>();
  second++;
  for (const [key, due] of waits) if (due <= second) waits.delete(key);
  for (const table of [db.crewSpot, db.crewSpotRoom, db.stationDrone])
    for (const { room } of table.iter()) if (room) busy.add(room);
  for (const row of [...db.crewPassGroup.iter()]) {
    const [stationId] = JSON.parse(row.id) as [string],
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

/** Sessions, access and connections change without a step. Until this has run, a group with somebody who
 * is gone has no pass, and somebody new is told of each person apart. */
export function stepCrewReaders(ctx: { db: Db }, wholeSecond: boolean) {
  if (wholeSecond) widenPasses(ctx);
  const { db } = ctx,
    known = new Set<string>();
  for (const row of [...db.crewPassGroup.iter()]) {
    const [stationId, room] = JSON.parse(row.id) as [string, string],
      members = membersOf(row);
    for (const [characterId, , connectionId] of members)
      known.add(characterId + connectionId);
    if (lasting(ctx, members, stationId, room).length < members.length)
      syncCrewReader(ctx, members[0]![0], stationId, room);
  }
  for (const { characterId, stationId, sharedRoom } of db.stationSeen.iter()) {
    if (!sharedRoom) continue;
    const body = db.character.id.find(characterId);
    if (!body?.connected) continue;
    for (const session of db.authSession.by_owner.filter(body.owner))
      if (session.game && !known.has(characterId + session.connectionId)) {
        syncCrewReader(ctx, characterId, stationId, sharedRoom);
        break;
      }
  }
}
