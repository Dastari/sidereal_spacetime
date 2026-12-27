/** Shared station positions (#1858). Only ordinary rooms participate. A pass
 * binds the room to a fixed group of game sessions entitled to receive it.
 * The anonymous view reads those dependencies too, so leaving or losing
 * access retracts its rows even from a subscription that never lets go. */
import { bytesToHex } from "@noble/hashes/utils.js";
import {
  table,
  t,
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
  type AnonymousViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { crewRows } from "./construction-passenger-views";
import { hasGameReadAccess } from "./game-read-access";
import { lastingSecret } from "./lasting-secret";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { personOf } from "./station-outside";
import {
  stationPeople,
  stationPlace,
  stationStructureOf,
} from "./station-visit";
import { checkStationSights, stationSeenAt } from "./station-ways";
import { leaveOutQueryBuilder } from "./view-query-builder";

type Schema = InferSchema<typeof world>;
type Context = ReducerCtx<Schema>;
type View = Pick<ViewCtx<Schema>, "db" | "sender">;
type Shared = Pick<AnonymousViewCtx<Schema>, "db">;
/** Without a row rooms are shared as soon as the world has its lasting secret. A row is what an
 * operator said last: a new generation, or an empty one while sharing is off. */
export const crewPassSwitch = table(
  { name: "crew_pass_switch" },
  { id: t.u8().primaryKey(), generation: t.string() },
);
/** Where others see a body changes much less often than the list of rooms
 * that body sees. Written alongside station_sight, also while no room is shared. */
export const stationSeen = table(
  { name: "station_seen" },
  {
    characterId: t.string().primaryKey(),
    stationId: t.string(),
    deck: t.i32(),
    seenStamp: t.string(),
    seenRoomsJson: t.string(),
    sharedRoom: t.string(),
  },
);
export const crewReady = table(
  { name: "crew_ready" },
  { connectionId: t.string().primaryKey(), pass: t.string() },
);
export const passRow = t.row("CrewPass", { pass: t.string().primaryKey() });

export function setCrewPasses(
  ctx: Context,
  args: { operationId: string; on: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-crew-passes",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  if (args.on && !db.lastingSecretRow.id.find(0))
    throw new SenderError("The world has no secret yet");
  const row = { id: 0, generation: args.on ? args.operationId : "" };
  if (db.crewPassSwitch.id.find(0)) db.crewPassSwitch.id.update(row);
  else db.crewPassSwitch.insert(row);
  for (const row of [...db.crewReady.iter()])
    db.crewReady.connectionId.delete(row.connectionId);
  if (args.on) checkStationSights(db);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

/** Undefined: nobody shares a room now. */
const generationOf = (ctx: Shared) => {
  const row = ctx.db.crewPassSwitch?.id.find(0);
  if (row) return row.generation || undefined;
  return ctx.db.lastingSecretRow?.id.find(0) ? "from the start" : undefined;
};

// Reject fabricated areas before scanning the station or depending on its rows.
function seal(ctx: Shared, area: string) {
  const bytes = lastingSecret(ctx.db, "station-crew-area", area);
  return bytes && bytesToHex(bytes);
}
type Reader = readonly [
  characterId: string,
  visitId: string,
  connectionId: string,
];
/** Only the deterministic encoding is reusable. Every call still reads the
 * live server seal and all the rows that decide who may read the room. A
 * different order simply signs the canonical list again. */
const recent = new Map<
  string,
  { generation: string; area: string; readers: Reader[]; pass: string }
>();
function signedRoom(
  ctx: Shared,
  generation: string,
  area: string,
  readers: Reader[],
) {
  const prefix = seal(ctx, area);
  if (!prefix) return;
  const old = recent.get(prefix);
  if (
    old &&
    old.generation === generation &&
    old.area === area &&
    old.readers.length === readers.length &&
    readers.every(([id, visit, connection], i) => {
      const member = old.readers[i]!;
      return (
        id === member[0] && visit === member[1] && connection === member[2]
      );
    })
  )
    return old.pass;
  const signature = lastingSecret(
    ctx.db,
    "station-crew",
    JSON.stringify([
      generation,
      area,
      readers.map((r) => JSON.stringify(r)).sort(),
    ]),
  );
  if (!signature) return;
  const pass = prefix + bytesToHex(signature) + area;
  if (readers.length <= 512) {
    if (recent.size >= 64 && !old) recent.clear();
    recent.set(prefix, { generation, area, readers, pass });
  }
  return pass;
}
/** Whoever comes or goes makes the pass of all its readers void, and until they have the next one each
 * of them is told of everybody apart. In a full hall that happens every second. So the readers of a
 * room are several groups, each with a pass of its own for the same list. */
const GROUPS = 6;
function groupOf(characterId: string) {
  let sum = 0;
  for (let i = 0; i < characterId.length; i++)
    sum = (sum * 31 + characterId.charCodeAt(i)) % 65_521;
  return sum % GROUPS;
}
type Visit = Parameters<NonNullable<Parameters<typeof stationPeople>[3]>>[0];
/** Who stands in this room for everybody who sees it, and in no other. */
const standsIn =
  (
    ctx: Shared,
    station: NonNullable<ReturnType<typeof stationStructureOf>>,
    stationId: string,
    roomId: string,
  ) =>
  (visit: Visit) =>
    !visit.hangarId &&
    !visit.linkId &&
    stationSeenAt(ctx, { station, stationId, deck: visit.deck, visit })
      ?.sharedRoom === roomId;

/** The room for one group of its readers. Without `every` it reads nobody else. */
function room(
  ctx: Shared,
  stationId: string,
  roomId: string,
  group: number,
  every: boolean,
) {
  const generation = generationOf(ctx);
  if (!generation) return;
  const station = stationStructureOf(ctx, stationId);
  if (!station?.rooms.has(roomId)) return;
  const bodies = [],
    readers: Reader[] = [],
    here = standsIn(ctx, station, stationId, roomId);
  // Filter before reading a body. The shared position view needs exact
  // character rows for this room only. The personal views still use places.
  for (const person of stationPeople(
    ctx,
    stationId,
    "",
    (visit) => (every || groupOf(visit.characterId) === group) && here(visit),
  )) {
    const { body, visit } = person;
    if (every) bodies.push(personOf(stationId, person));
    if (
      groupOf(body.id) !== group ||
      !body.connected ||
      !hasGameReadAccess(ctx.db, body.owner) ||
      activeCharacterIdFor(ctx.db, body.owner) !== body.id
    )
      continue;
    for (const session of ctx.db.authSession.by_owner.filter(body.owner))
      if (session.game)
        readers.push([body.id, visit.visitId, session.connectionId]);
  }
  if (!readers.length) return;
  const area = JSON.stringify([stationId, roomId, group]);
  const pass = signedRoom(ctx, generation, area, readers);
  if (pass) return { pass, bodies, readers, here };
}

function ownRoom(ctx: View) {
  if (!generationOf(ctx)) return;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return;
  const place = stationPlace(ctx, actor);
  if (!place || place.hangarId || place.visit.linkId) return;
  // sharedRoom is set only when this person sees the room and is
  // visible there alone. Their outlook through other doors is irrelevant.
  const id = stationSeenAt(ctx, place)?.sharedRoom;
  if (!id) return;
  const found = room(ctx, place.stationId, id, groupOf(actor.id), false);
  if (found?.readers.some(([reader]) => reader === actor.id)) return found;
}
export function ownCrewPass(ctx: View) {
  const found = ownRoom(ctx);
  return found ? [{ pass: found.pass }] : [];
}

export function roomCrew(raw: Shared, { pass }: { pass: string }) {
  leaveOutQueryBuilder();
  if (
    typeof pass !== "string" ||
    pass.length > 1024 ||
    !/^[0-9a-f]{128}\["/.test(pass)
  )
    return [];
  if (seal(raw, pass.slice(128)) !== pass.slice(0, 64)) return [];
  let area: unknown;
  try {
    area = JSON.parse(pass.slice(128));
  } catch {
    return [];
  }
  if (
    !Array.isArray(area) ||
    area.length !== 3 ||
    typeof area[0] !== "string" ||
    typeof area[1] !== "string" ||
    typeof area[2] !== "number"
  )
    return [];
  const found = room(raw, area[0], area[1], area[2], true);
  return found?.pass === pass ? crewRows(raw, found.bodies) : [];
}

/** Pages that do not understand the pass, or have not received their rows
 * yet, keep the complete crew. A readiness claim can only subtract rows. */
export function sayCrewReady(ctx: Context, { pass }: { pass: string }) {
  const connectionId = ctx.connectionId!.toHexString(),
    table = ctx.db.crewReady;
  if (!pass) {
    table.connectionId.delete(connectionId);
    return;
  }
  if (ownRoom(ctx as unknown as View)?.pass !== pass)
    throw new SenderError("The room changed");
  const row = { connectionId, pass };
  if (table.connectionId.find(connectionId)) table.connectionId.update(row);
  else table.insert(row);
}
/** Who comes to the caller through the list of their room. Undefined: nobody. */
export function sharedCrew(ctx: View) {
  const found = ownRoom(ctx);
  if (!found) return;
  let ready = false;
  for (const session of ctx.db.authSession.by_owner.filter(ctx.sender)) {
    if (!session.game) continue;
    if (
      ctx.db.crewReady.connectionId.find(session.connectionId)?.pass !==
      found.pass
    )
      return;
    ready = true;
  }
  if (ready) return found.here;
}
