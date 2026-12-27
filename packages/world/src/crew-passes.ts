/** Shared station positions (#1858). Only ordinary rooms participate. A pass
 * binds the room to the complete set of game sessions entitled to receive it.
 * The anonymous view reads those dependencies too, so leaving or losing
 * access retracts its rows even from a subscription that never lets go. */
import { placedContext } from "./character-place";
import { framePoints } from "./crew-frames";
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
export const crewPassSwitch = table(
  { name: "crew_pass_switch" },
  { id: t.u8().primaryKey(), generation: t.string() },
);
/** Where others see a body changes much less often than the list of rooms
 * that body sees. Written alongside station_sight, only while enabled. */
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
  db.crewPassSwitch.id.delete(0);
  for (const row of [...(db.crewFrame?.iter() ?? [])])
    db.crewFrame.area.delete(row.area);
  for (const row of [...db.crewReady.iter()])
    db.crewReady.connectionId.delete(row.connectionId);
  for (const row of [...db.stationSeen.iter()])
    db.stationSeen.characterId.delete(row.characterId);
  for (const row of [...db.watchSignalState.iter()])
    db.watchSignalState.stationId.delete(row.stationId);
  if (args.on) {
    db.crewPassSwitch.insert({ id: 0, generation: args.operationId });
    checkStationSights(db);
  }
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: request,
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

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
    if (recent.size >= 8 && !old) recent.clear();
    recent.set(prefix, { generation, area, readers, pass });
  }
  return pass;
}
function room(ctx: Shared, stationId: string, roomId: string) {
  const generation = ctx.db.crewPassSwitch.id.find(0)?.generation;
  if (!generation) return;
  const station = stationStructureOf(ctx, stationId);
  if (!station?.rooms.has(roomId)) return;
  const bodies = [],
    readers: Reader[] = [];
  // Filter before reading a body. The shared position view needs exact
  // character rows for this room only. The personal views still use places.
  for (const person of stationPeople(
    ctx,
    stationId,
    "",
    (visit) =>
      !visit.linkId &&
      stationSeenAt(ctx, {
        station,
        stationId,
        deck: visit.deck,
        visit,
      })?.sharedRoom === roomId,
  )) {
    const { body, visit } = person;
    bodies.push(personOf(stationId, person));
    if (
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
  const area = JSON.stringify([stationId, roomId]);
  const pass = signedRoom(ctx, generation, area, readers);
  if (pass) return { pass, bodies };
}

function ownRoom(ctx: View) {
  if (!ctx.db.crewPassSwitch?.id.find(0)) return;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return;
  const place = stationPlace(ctx, actor);
  if (!place || place.hangarId || place.visit.linkId) return;
  // sharedRoom is set only when this person sees the room and is
  // visible there alone. Their outlook through other doors is irrelevant.
  const id = stationSeenAt(ctx, place)?.sharedRoom;
  if (!id) return;
  const group = room(ctx, place.stationId, id);
  if (group?.bodies.some(({ body }) => body.id === actor.id)) return group;
}
export function ownCrewPass(ctx: View) {
  const group = ownRoom(ctx);
  return group ? [{ pass: group.pass }] : [];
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
    area.length !== 2 ||
    !area.every((x) => typeof x === "string")
  )
    return [];
  const frame = raw.db.crewFrame?.area.find(pass.slice(128));
  const group = room(frame ? placedContext(raw) : raw, area[0], area[1]);
  if (group?.pass !== pass) return [];
  if (frame) {
    const points = framePoints(frame);
    for (const person of group.bodies) {
      const { body, location } = person;
      const point = points.get(body.id);
      if (
        !point ||
        point[1] !== location.visitId ||
        point[2] !== String(location.revision)
      )
        continue;
      // Avoid spreading a placed body. Its coordinate getters would
      // subscribe this projection to every individual movement.
      person.body = {
        id: body.id,
        owner: body.owner,
        name: body.name,
        shipId: body.shipId,
        connected: body.connected,
        localX: point[3],
        localY: point[4],
        sprinting: point[5],
      };
    }
  }
  return crewRows(raw, group.bodies);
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
export function sharedCrew(ctx: View) {
  const group = ownRoom(ctx);
  if (!group) return;
  let ready = false;
  for (const session of ctx.db.authSession.by_owner.filter(ctx.sender)) {
    if (!session.game) continue;
    if (
      ctx.db.crewReady.connectionId.find(session.connectionId)?.pass !==
      group.pass
    )
      return;
    ready = true;
  }
  if (ready) return new Set(group.bodies.map(({ body }) => body.id));
}
