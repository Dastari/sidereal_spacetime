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
import { activeCharacterFor } from "./active-character";
import { visibleCombatActions } from "./combat";
import { bodyPresentation } from "./crew-presentation";
import { crewGroup, groupOf } from "./crew-readers";
import { crewSeenFrom, idsSeenFrom } from "./crew-spots";
import { guardsIn } from "./drones";
import { itemDefinitions } from "./item-definitions";
import { visibleActiveEffects } from "./item-effects";
import { lastingSecret } from "./lasting-secret";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import {
  stationPeople,
  stationPlace,
  stationStructureOf,
  visitDeckId,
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
  {
    name: "station_seen",
    indexes: [
      {
        accessor: "by_shared",
        algorithm: "btree",
        columns: ["stationId", "sharedRoom"],
      },
    ],
  },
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
/** The same area and number give the same pass, so the signature is kept. The live seal is asked each time. */
const recent = new Map<string, { seal: string; pass: string }>();
function signedRoom(
  ctx: Shared,
  generation: string,
  area: string,
  serial: bigint,
) {
  const prefix = seal(ctx, area);
  if (!prefix) return;
  const key = JSON.stringify([generation, area, serial.toString()]),
    old = recent.get(key);
  if (old?.seal === prefix) return old.pass;
  const signature = lastingSecret(ctx.db, "station-crew", key);
  if (!signature) return;
  const pass = prefix + bytesToHex(signature) + area;
  if (recent.size >= 256) recent.clear();
  recent.set(key, { seal: prefix, pass });
  return pass;
}
/** The room for one group of its readers. */
function room(ctx: Shared, stationId: string, roomId: string, group: number) {
  const generation = generationOf(ctx),
    found = generation && crewGroup(ctx, stationId, roomId, group);
  if (!found) return;
  const pass = signedRoom(
    ctx,
    generation!,
    JSON.stringify([stationId, roomId, group]),
    found.serial,
  );
  return pass ? { ...found, pass, stationId } : undefined;
}

function ownRoom(ctx: View) {
  if (!generationOf(ctx)) return;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (!actor?.connected) return;
  const place = stationPlace(ctx, actor);
  if (!place) return;
  // sharedRoom is set only when this person sees the room and is
  // visible there alone. Their outlook through other doors is irrelevant.
  const id = stationSeenAt(ctx, place)?.sharedRoom;
  if (!id) return;
  const found = room(ctx, place.stationId, id, groupOf(actor.id));
  if (found?.members.some(([reader]) => reader === actor.id)) return found;
}
export function ownCrewPass(ctx: View) {
  const found = ownRoom(ctx);
  return found ? [{ pass: found.pass }] : [];
}

/** The room of a pass that still counts. `ctx` is a placed context (character-place.ts). */
function opened(ctx: Shared, pass: unknown) {
  leaveOutQueryBuilder();
  if (
    typeof pass !== "string" ||
    pass.length > 1024 ||
    !/^[0-9a-f]{128}\["/.test(pass)
  )
    return;
  if (seal(ctx, pass.slice(128)) !== pass.slice(0, 64)) return;
  let area: unknown;
  try {
    area = JSON.parse(pass.slice(128));
  } catch {
    return;
  }
  if (
    !Array.isArray(area) ||
    area.length !== 3 ||
    typeof area[0] !== "string" ||
    typeof area[1] !== "string" ||
    typeof area[2] !== "number"
  )
    return;
  const found = room(ctx, area[0], area[1], area[2]);
  return found?.pass === pass ? found : undefined;
}
/** Everybody who is seen from the rooms of the pass. Whoever may read it sees all of them (`seesPerson`). */
export function roomCrew(ctx: Shared, { pass }: { pass: string }) {
  const found = opened(ctx, pass);
  return found ? crewSeenFrom(ctx.db, found.stationId, found.rooms) : [];
}
function bodiesOf(ctx: Shared, pass: string) {
  const found = opened(ctx, pass);
  return found
    ? idsSeenFrom(ctx.db, found.stationId, found.rooms).map((id) => ({
        body: { id, shipId: found.stationId },
      }))
    : [];
}
/** Their looks, as `visible_crew_presentation` tells them. */
export function roomLooks(ctx: Shared, { pass }: { pass: string }) {
  const bodies = bodiesOf(ctx, pass);
  if (!bodies.length) return [];
  const defs = itemDefinitions(ctx);
  return bodies.flatMap(({ body }) => {
    const visit = ctx.db.stationVisit.characterId.find(body.id);
    return visit
      ? [{ deckId: visitDeckId(visit), ...bodyPresentation(ctx, body, defs) }]
      : [];
  });
}
/** Their last shots, throws and reloads, as `visible_combat_actions` tells them. */
export const roomActions = (ctx: Shared, { pass }: { pass: string }) =>
  visibleCombatActions(ctx, { bodies: bodiesOf(ctx, pass) });
/** What is at work on them. What is left of a shield is only for its owner. */
export const roomEffects = (ctx: Shared, { pass }: { pass: string }) =>
  visibleActiveEffects(ctx, { bodies: bodiesOf(ctx, pass) }, []);

/** The guards of the station in those rooms, as `visible_drones` tells them to people without a warning. */
export function roomDrones(ctx: Shared, { pass }: { pass: string }) {
  const found = opened(ctx, pass);
  return found ? guardsIn(ctx, found.stationId, found.rooms) : [];
}

/** Said before the pass by pages that also read looks, actions, effects and drones through it. */
const ALL = "all ";
/** Pages that do not understand the pass, or have not received their rows
 * yet, keep the complete crew. A readiness claim can only subtract rows. */
export function sayCrewReady(ctx: Context, { pass }: { pass: string }) {
  const connectionId = ctx.connectionId!.toHexString(),
    table = ctx.db.crewReady;
  if (!pass) {
    table.connectionId.delete(connectionId);
    return;
  }
  const key = pass.startsWith(ALL) ? pass.slice(ALL.length) : pass;
  if (ownRoom(ctx as unknown as View)?.pass !== key)
    throw new SenderError("The room changed");
  const row = { connectionId, pass };
  if (table.connectionId.find(connectionId)) table.connectionId.update(row);
  else table.insert(row);
}
/** The rooms whose people come to the caller through the shared lists, if there are any. */
export function sharedCrew(ctx: View, looks = false) {
  // Nearly always nobody has said a word, or all have; so this is asked before the room itself.
  const said = new Set<string | undefined>();
  for (const session of ctx.db.authSession?.by_owner.filter(ctx.sender) ?? [])
    if (session.game)
      said.add(ctx.db.crewReady.connectionId.find(session.connectionId)?.pass);
  if (!said.size || said.has(undefined)) return;
  const found = ownRoom(ctx);
  if (!found) return;
  const all = ALL + found.pass;
  for (const pass of said)
    if (pass !== all && (looks || pass !== found.pass)) return;
  return found.rooms;
}
