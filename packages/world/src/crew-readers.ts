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
    ? { serial: row.serial, members }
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
  const membersJson = JSON.stringify([...kept, ...came]);
  // The number stays only while nobody has left.
  if (row && kept.length === members.length)
    return void table.serial.update({ ...row, membersJson });
  if (row) table.id.delete(id);
  if (kept.length + came.length) table.insert({ serial: 0n, id, membersJson });
}

/** Sessions, access and connections change without a step. Until this has run, a group with somebody who
 * is gone has no pass, and somebody new is told of each person apart. */
export function stepCrewReaders(ctx: { db: Db }) {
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
