/**
 * Placing plan stations, arriving, leaving and walking on them (#490).
 * Walking uses the ship's collision, speeds and step payments: `walkFor` in
 * index.ts calls `stepStationActor` for each 50 ms like it does for a ship deck.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import {
  canOccupyDeck,
  sweepDeckCircle,
  withoutPenetratedObstacles,
} from "@sidereal/sim/construction-collision";
import {
  STATION_BODY_RADIUS_M,
  stationDeckElevation,
  stationStructure,
  stationToWing,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { freeStationSpot } from "@sidereal/sim/station-walk";
import { shipToWorld, worldToShip } from "@sidereal/sim/eva";
import { activeCharacterFor } from "./active-character";
import { clearAim } from "./combat";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { commitAboard, ownedDeckAccess } from "./eva";
import { freeDeckSpot } from "./character-death";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { stationFrame, stationPeople, stationPlace } from "./station-visit";
import { settleOnStation, stationPassages } from "./station-passages";
import { beforeStationWalk, onStationLeave } from "./station-hooks";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

export const STATION_STAGES = ["off", "testers", "public"] as const;
/** How near the ship must be to the station's outline to send somebody over. */
export const STATION_ENTRY_RANGE_M = 250;
const BODY_SPACING_M = 0.8;
const fail = (message: string): never => {
  throw new SenderError(message);
};

/** May this account know that the station exists? */
export function stationKnownTo(
  db: Pick<ReadContext["db"], "stationTester">,
  host: Pick<Host, "stage">,
  owner: Context["sender"],
) {
  return (
    host.stage === "public" ||
    (host.stage === "testers" && !!db.stationTester.owner.find(owner))
  );
}

// ---------------------------------------------------------------- operator

/** Place a station, or change one that nobody is on. */
export function placeStation(
  ctx: Context,
  args: {
    operationId: string;
    stationId: string;
    planId: string;
    planRevision: number;
    systemId: string;
    name: string;
    factionId: string;
    x: number;
    y: number;
    heading: number;
    stage: string;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "place-station",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const { operationId, ...place } = args;
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(args.stationId))
    fail("Station ID must be 3-63 lower-case letters, digits or '-'");
  if (!stationStructure(args.planId, args.planRevision))
    fail("Unknown station plan revision");
  if (!db.worldSystem.id.find(args.systemId)) fail("Unknown system");
  if (![args.x, args.y, args.heading].every(Number.isFinite))
    fail("Invalid station position");
  if (!STATION_STAGES.some((stage) => stage === args.stage))
    fail("Stage must be off, testers or public");
  if (args.name.trim().length < 2 || args.name.length > 64)
    fail("Station name must be 2-64 characters");
  if (
    db.ship.id.find(args.stationId) ||
    db.constructionInstance.id.find(args.stationId)
  )
    fail("Station ID is already used by a ship");
  const old = db.stationPlanHost.stationId.find(args.stationId);
  const moved =
    old &&
    (old.planId !== args.planId ||
      old.planRevision !== args.planRevision ||
      old.systemId !== args.systemId ||
      old.x !== args.x ||
      old.y !== args.y ||
      old.heading !== args.heading);
  if (moved && [...db.stationVisit.by_station.filter(args.stationId)].length)
    fail("Someone is on the station");
  const row = {
    ...place,
    revision: (old?.revision ?? 0n) + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  if (old) db.stationPlanHost.stationId.update(row);
  else db.stationPlanHost.insert(row);
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ before: old ?? null, after: row }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
/** Let the account of one character see stations that are not public yet. */
export function setStationTester(
  ctx: Context,
  args: { operationId: string; characterId: string; allowed: boolean },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    kind = "set-station-tester",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, args.operationId, kind, request)) return;
  const actor = db.character.id.find(args.characterId);
  if (!actor) throw new SenderError("Unknown character");
  const old = db.stationTester.owner.find(actor.owner);
  if (args.allowed && !old)
    db.stationTester.insert({
      owner: actor.owner,
      addedMicros: ctx.timestamp.microsSinceUnixEpoch,
    });
  if (!args.allowed && old) db.stationTester.owner.delete(actor.owner);
  db.shipOperatorOperation.insert({
    operationId: args.operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ before: !!old, after: args.allowed }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------- arriving and leaving

function clearControls(ctx: Context, characterId: string) {
  const input = ctx.db.input.characterId.find(characterId);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
      walkOwedMicros: 0n,
      updatedMicros: 0n,
    });
  clearAim(ctx, characterId);
}
/** On their feet, free of every seat, stair, tow and visit. */
function requireFree(ctx: Context, actor: Actor) {
  const { db } = ctx,
    { id } = actor;
  if (
    db.couchSeat.characterId.find(id) ||
    db.constructionPilotSeat.characterId.find(id) ||
    db.constructionTraversal.characterId.find(id) ||
    db.constructionStairWalk.characterId.find(id) ||
    db.constructionFlightReview.characterId.find(id) ||
    db.station.shipId.find(actor.shipId)?.occupantId === id
  )
    fail("Stand up first");
  if (db.evaBody.characterId.find(id)) fail("Come back inside first");
}
const taken =
  (ctx: Context, stationId: string, deck: number, self: string) =>
  (x: number, y: number) => {
    for (const other of stationPeople(ctx, stationId))
      if (
        other.body.id !== self &&
        other.deck === deck &&
        Math.hypot(other.x - x, other.y - y) < BODY_SPACING_M
      )
        return true;
    return false;
  };
/**
 * Put a character at (or as near as there is room to) a place on a station: for
 * arrivals, stairs, lifts and respawns. False when there is no room there.
 */
export function placeOnStation(
  ctx: Context,
  characterId: string,
  stationId: string,
  at: { deck: number; x: number; y: number },
): boolean {
  const { db } = ctx,
    host = db.stationPlanHost.stationId.find(stationId),
    actor = db.character.id.find(characterId),
    station = host && stationStructure(host.planId, host.planRevision);
  if (!actor || !station) return false;
  const spot = freeStationSpot(
    station,
    stationId,
    at.deck,
    stationPassages(ctx, stationId),
    at,
    taken(ctx, stationId, at.deck, characterId),
  );
  if (!spot) return false;
  const old = db.stationVisit.characterId.find(characterId);
  if (old?.stationId === stationId)
    db.stationVisit.characterId.update({
      ...old,
      deck: at.deck,
      z: stationDeckElevation(station.plan, at.deck),
      linkId: "",
      revision: old.revision + 1n,
    });
  else {
    if (old) return false;
    db.stationVisit.insert({
      characterId,
      owner: actor.owner,
      stationId,
      visitId: ctx.newUuidV4().toString(),
      deck: at.deck,
      z: stationDeckElevation(station.plan, at.deck),
      linkId: "",
      returnShipId: actor.shipId,
      returnX: actor.localX,
      returnY: actor.localY,
      revision: 1n,
    });
    db.constructionLocation.characterId.delete(characterId);
    markShipFlightDirty(ctx, actor.shipId);
  }
  db.character.id.update({
    ...actor,
    shipId: stationId,
    localX: spot.x,
    localY: spot.y,
    sprinting: false,
  });
  clearControls(ctx, characterId);
  return true;
}
/** Put a character on free floor in a room, for example to wake up in Medical. */
export function placeInStationRoom(
  ctx: Context,
  characterId: string,
  stationId: string,
  roomId: string,
): boolean {
  const host = ctx.db.stationPlanHost.stationId.find(stationId),
    station = host && stationStructure(host.planId, host.planRevision),
    room = station?.rooms.get(roomId);
  if (!station || !room) return false;
  const [x0, y0, x1, y1] = room.rect,
    wing = station.plan.wings.find(({ id }) => id === room.wing)!,
    middle = [(x0 + x1) / 2, (y0 + y1) / 2];
  // From the middle of the room outwards; the first free cell wins.
  const cells: [number, number][] = [];
  for (let y = y0 + 1; y < y1; y += 2)
    for (let x = x0 + 1; x < x1; x += 2) cells.push([x, y]);
  const far = ([x, y]: [number, number]) =>
    Math.hypot(x - middle[0]!, y - middle[1]!);
  for (const cell of cells.sort((a, b) => far(a) - far(b)).slice(0, 64)) {
    const [x, y] = wingToStation(wing, cell);
    if (station.roomAt(room.deck, x, y) !== room) continue;
    if (placeOnStation(ctx, characterId, stationId, { deck: room.deck, x, y }))
      return true;
  }
  return false;
}
/** Who dies on a station wakes up in its medical room, if it has one. */
export function wakeOnStation(ctx: Context, characterId: string) {
  const visit = ctx.db.stationVisit?.characterId.find(characterId),
    host = visit && ctx.db.stationPlanHost.stationId.find(visit.stationId),
    room =
      host &&
      stationStructure(host.planId, host.planRevision)?.plan.rooms.find(
        ({ district }) => district === "medical",
      );
  if (visit && room)
    placeInStationRoom(ctx, characterId, visit.stationId, room.id);
}
/** Metres from a world point to the station's rooms, 0 when over them. */
export function distanceToStation(
  host: Host,
  point: { x: number; y: number },
): number {
  const station = stationStructure(host.planId, host.planRevision);
  if (!station) return Infinity;
  const at = worldToShip(poseOf(host), [point.x, point.y]);
  let best = Infinity;
  for (const wing of station.plan.wings) {
    const [lx, ly] = stationToWing(wing, at),
      [x0, y0, x1, y1] = wing.bounds;
    best = Math.min(
      best,
      Math.hypot(Math.max(x0 - lx, 0, lx - x1), Math.max(y0 - ly, 0, ly - y1)),
    );
  }
  return best;
}
export const poseOf = (host: Pick<Host, "x" | "y" | "heading">) => ({
  x: host.x,
  y: host.y,
  vx: 0,
  vy: 0,
  heading: host.heading,
  omega: 0,
});
/**
 * "Go to the station" from your own ship nearby. A stand-in for docking: the
 * docking lane admits through a berth with `placeOnStation` instead.
 */
export function enterStation(ctx: Context, args: { stationId: string }) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    host = db.stationPlanHost.stationId.find(args.stationId);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (!host || !stationKnownTo(db, host, ctx.sender))
    throw new SenderError("No such station");
  if (actor.shipId === host.stationId) return;
  requireFree(ctx, actor);
  const access = ownedDeckAccess(ctx, actor, actor.shipId),
    location = db.constructionLocation.characterId.find(actor.id);
  if (!access || location?.instanceId !== actor.shipId)
    throw new SenderError("Go from aboard your own ship");
  if (
    access.motion.systemId !== host.systemId ||
    distanceToStation(host, access.motion) > STATION_ENTRY_RANGE_M
  )
    fail("Fly closer to the station first");
  const station = stationStructure(host.planId, host.planRevision)!,
    { plan } = station;
  // Arrivals come in through the first collar with room behind it.
  for (const berth of plan.berths.filter(({ kind }) => kind === "collar")) {
    const wing = plan.wings.find(({ id }) => id === berth.wing)!,
      [x, y] = wingToStation(wing, [
        berth.at[0] - berth.normal[0] * 2,
        berth.at[1] - berth.normal[1] * 2,
      ]);
    if (
      placeOnStation(ctx, actor.id, host.stationId, {
        deck: station.rooms.get(berth.room)!.deck,
        x,
        y,
      })
    )
      return;
  }
  fail("The arrivals area is full");
}
/** Back to the deck of the ship you came from. */
export function leaveStation(ctx: Context) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    visit = actor && db.stationVisit.characterId.find(actor.id);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (!visit) return;
  requireFree(ctx, actor);
  if (!returnToShip(ctx, actor.id))
    fail("Your ship has no room for you, or is not there any more");
}
/**
 * From the station to a ship's deck. Without `to` they return to the ship and
 * place they came from; docking gives the ship at the collar and the hatch.
 * Only their own ship. False changes nothing.
 */
export function returnToShip(
  ctx: Context,
  characterId: string,
  to?: { shipId: string; x: number; y: number },
): boolean {
  const { db } = ctx,
    actor = db.character.id.find(characterId),
    visit = db.stationVisit.characterId.find(characterId);
  if (!actor || !visit) return false;
  const shipId = to?.shipId ?? visit.returnShipId;
  // While visiting, the admission still names the ship they came from.
  const access = ownedDeckAccess(
    ctx,
    { ...actor, shipId: visit.returnShipId },
    shipId,
  );
  if (!access) return false;
  const place = {
    characterId,
    visitId: visit.visitId,
    instanceId: access.instance.id,
    deckId: access.deck.id,
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    revision: 0n,
  };
  const spot =
    freeDeckSpot(ctx, actor, access.instance, access.deck, place, [
      to?.x ?? visit.returnX,
      to?.y ?? visit.returnY,
    ]) ??
    freeDeckSpot(ctx, actor, access.instance, access.deck, place, [
      access.instance.spawnX,
      access.instance.spawnY,
    ]);
  if (!spot) return false;
  onStationLeave(ctx, characterId, visit.stationId);
  db.stationVisit.characterId.delete(characterId);
  commitAboard(
    ctx,
    actor,
    undefined,
    access.instance.id,
    access.deck.id,
    [spot.x, spot.y],
    access,
  );
  clearControls(ctx, characterId);
  return true;
}

// ------------------------------------------------------------------- walking

/** One step of at most 50 ms. False: this character is not on a station. */
export function stepStationActor(
  ctx: Context,
  actor: Actor,
  command: { dx: number; dy: number; sprint: boolean },
  seconds: number,
): boolean {
  if (!ctx.db.stationVisit?.characterId.find(actor.id)) return false;
  const place = stationPlace(ctx, actor);
  if (!place) return true;
  const position: [number, number] = [actor.localX, actor.localY],
    start = { shipId: place.stationId, deckId: place.deckId, position },
    frame = withoutPenetratedObstacles(
      stationFrame(ctx, place, place),
      position,
      STATION_BODY_RADIUS_M,
    );
  // Like a ship deck: an unsupported body stays where it is.
  if (!canOccupyDeck(frame, start, STATION_BODY_RADIUS_M)) return true;
  const norm = Math.max(1, Math.hypot(command.dx, command.dy)),
    reach =
      ((command.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) * seconds) / norm;
  const [localX, localY] = sweepDeckCircle(
    frame,
    start,
    [command.dx * reach, command.dy * reach],
    STATION_BODY_RADIUS_M,
  ).position;
  const moved = localX !== actor.localX || localY !== actor.localY,
    sprinting = command.sprint && moved;
  if (moved || sprinting !== actor.sprinting)
    ctx.db.character.id.update({ ...actor, localX, localY, sprinting });
  const next = settleOnStation(ctx, place, { x: localX, y: localY }),
    { visit } = place;
  if (
    next.deck !== visit.deck ||
    next.z !== visit.z ||
    next.linkId !== visit.linkId
  )
    ctx.db.stationVisit.characterId.update({
      ...visit,
      ...next,
      revision: next.deck === visit.deck ? visit.revision : visit.revision + 1n,
    });
  return true;
}
/** Once per world step, before anybody walks. Empty stations cost nothing. */
export function stepStations(ctx: Context) {
  const occupied = new Set<string>();
  for (const { stationId } of ctx.db.stationVisit?.iter() ?? [])
    occupied.add(stationId);
  for (const stationId of occupied) beforeStationWalk(ctx, stationId);
}

// --------------------------------------------------------------------- views

export function visibleStations(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    admission = actor && ctx.db.worldAdmission.characterId.find(actor.id);
  if (!admission) return [];
  return [...ctx.db.stationPlanHost.by_system.filter(admission.systemId)]
    .filter(
      (host) =>
        actor.shipId === host.stationId ||
        stationKnownTo(ctx.db, host, ctx.sender),
    )
    .map(({ updatedMicros: _, ...host }) => host);
}
export function ownStationVisit(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    visit = actor && ctx.db.stationVisit.characterId.find(actor.id);
  return visit && visit.stationId === actor.shipId
    ? [
        {
          characterId: visit.characterId,
          stationId: visit.stationId,
          visitId: visit.visitId,
          deck: visit.deck,
          z: visit.z,
          linkId: visit.linkId,
          returnShipId: visit.returnShipId,
          revision: visit.revision,
        },
      ]
    : [];
}
/** World point of a place on a station, for the space view and for docking. */
export const stationToWorld = (host: Host, at: { x: number; y: number }) =>
  shipToWorld(poseOf(host), [at.x, at.y]);
