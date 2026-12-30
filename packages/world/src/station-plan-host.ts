import { clearSurfaceDamage } from "./surface-damage";
import { fitStationHolders } from "./station-extinguishers";
/**
 * Placing plan stations, arriving, leaving and walking on them (#490).
 * Walking uses the ship's collision, speeds and step payments. Each
 * sweep covers at most 50 ms, even when saving several at once.
 */
import type { StationPlan } from "@sidereal/content/station-plan";
import { HOME_PAD_PLAN, coreOfPad } from "@sidereal/content/home-pad";
import { stationStaff } from "./station-staff";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { visitorStationShell } from "./station-room-views";
import { placedHere } from "./station-trespass";
import { changePlanMachines, planMachines } from "./developer-machines";
import { giveRescueSuit } from "./rescue-suit";
import type world from "./index";
import { deliveriesOf } from "./station-economy";
import { followShip } from "./star-system";
import { SPRINT_SPEED_MPS, WALK_SPEED_MPS } from "@sidereal/sim";
import {
  canOccupyDeck,
  canReachOnDeck,
  walkDeckCircle,
  withoutPenetratedObstacles,
} from "@sidereal/sim/construction-collision";
import {
  readStationDeckId,
  STATION_BODY_RADIUS_M,
  stationDeckElevation,
  stationDockDeck,
  wingToStation,
} from "@sidereal/sim/station-structure";
import { shuttleStop } from "@sidereal/sim/station-shuttle";
import { hatchBehind, hatchFront } from "@sidereal/sim/station-airlock";
import { BODY_HEIGHT_M } from "@sidereal/sim/body";
import {
  freeStationSpot,
  outOfWall,
  stationHeadroom,
} from "@sidereal/sim/station-walk";
import {
  inUse,
  onlyPeopleDiffer,
  whyNotInUse,
  type StationUse,
} from "@sidereal/sim/station-in-use";
import { lineObstacles } from "@sidereal/sim/factory-line-designs";
import { shipToWorld } from "@sidereal/sim/eva";
import { readGroundPlacement } from "@sidereal/sim/ground-placement";
import { worldToStation } from "@sidereal/sim/station-docking";
import { activeCharacterFor } from "./active-character";
import { clearAim } from "./combat";
import { isDead } from "./combat-damage";
import { markShipFlightDirty } from "./construction-flight-dirty";
import {
  commitAboard,
  ownedDeckAccess,
  type BoardingAuthorityResult,
} from "./eva";
import { freeDeckSpot } from "./character-death";
import {
  archiveJson,
  priorOperation,
  requireShipOperator,
} from "./ship-operator";
import { WALK_STEP_MICROS } from "@sidereal/sim/walking-catch-up";
import { carryAcross } from "./crew-carry";
import { saveCharacter } from "./character-place";
import { settlePassengerAshore } from "./construction-passenger-authority";
import { keepCrouched, type StepOver } from "./crew-stance";
import { layoutOf } from "./factory-floor-space";
import {
  ALL_HANGARS,
  fitsStationStairs,
  stationFrame,
  stationPeople,
  stationPlace,
  stationStairLoad,
} from "./station-visit";
import {
  stairLoadOf,
  type StairLoad,
  type StationLive,
} from "@sidereal/sim/station-ways";
import { shipPrefabBinding } from "./ship-logic";
import { shipMotionsIn } from "./ship-motion";
import {
  hangarStairM,
  settleOnStation,
  stationPassages,
} from "./station-passages";
import { berthedShips } from "./station-berths";
import { stageObstruction } from "./station-hull";
import { hangarOf, padUnder } from "./station-hangars";
import {
  findPublishedStationBlueprint,
  stationStructureFor,
} from "./station-plans";
import { developerRights } from "./developer";
import { beforeStationWalk, onStationLeave } from "./station-hooks";
import { startOutlook } from "./station-outlook";
import { endAreaReady } from "./ship-area";
import { distanceToStation, stationKnownTo } from "./station-near";
import { renewStationSights } from "./station-sight-changes";
import { settleOnWays, stationLive, syncStationSight } from "./station-ways";

export { distanceToStation, stationKnownTo };

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type Host = NonNullable<
  ReturnType<Context["db"]["stationPlanHost"]["stationId"]["find"]>
>;
type Actor = NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>;

export const STATION_STAGES = ["off", "testers", "public", "found"] as const;
const BODY_SPACING_M = 0.8;
const fail = (message: string): never => {
  throw new SenderError(message);
};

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
  const { operationId, ...place } = args,
    { old, row } = writeStation(ctx, place);
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({ before: old ?? null, after: row }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}
type Placed = Omit<Host, "revision" | "updatedMicros">;
/** What lies on the floors of a station: crates and piles, those in an own hangar too. */
function* thingsOnFloor({ db }: Context, stationId: string) {
  for (const box of db.inventoryContainer?.by_ship.filter(stationId) ?? []) {
    const binding = db.storageBinding.containerId.find(box.id),
      lies = binding && readGroundPlacement(binding.placementId),
      deck = lies?.version === 2 && readStationDeckId(lies.deckId);
    if (deck) yield { deck: deck.deck, x: box.localX, y: box.localY };
  }
  for (const pile of db.salvageContainer?.by_ship.filter(stationId) ?? []) {
    const deck = readStationDeckId(pile.deckId);
    if (deck) yield { deck: deck.deck, x: pile.x, y: pile.y };
  }
}
/** Who and what keeps a station from being empty. A ship that was let go flies by itself, and its
 * claim ends once it is away. */
function stationUse(
  ctx: Context,
  old: Placed,
  planned: ReadonlySet<string>,
): StationUse {
  const { db } = ctx,
    at = (body: { x: number; y: number }) => {
      const [x, y] = worldToStation(old, [body.x, body.y]);
      return { x, y };
    },
    shipName = (id: string) => db.ship.id.find(id)?.name || "A ship",
    claims = [
      ...(db.stationBerthClaim?.by_station.filter(old.stationId) ?? []),
    ].filter(({ phase }) => phase !== "departing"),
    // The clamps have these. The others fly.
    clamped = new Set(
      claims
        .filter(({ phase }) => phase !== "hold" && phase !== "assigned")
        .map(({ shipId }) => shipId),
    );
  return {
    people: [...stationPeople(ctx, old.stationId, ALL_HANGARS)].map(
      ({ body, visit, deck, x, y }) => ({
        ...{ name: body.name, deck, x, y },
        link: visit.linkId || undefined,
        load: stationStairLoad(db, body.id),
      }),
    ),
    outside: [
      ...[...(db.evaBody?.iter() ?? [])]
        .filter(({ systemId }) => systemId === old.systemId)
        .map((body) => ({
          name: db.character.id.find(body.characterId)?.name ?? "Somebody",
          ...at(body),
        })),
      ...[...shipMotionsIn(db, old.systemId)]
        .filter(({ shipId }) => !clamped.has(shipId))
        .map((motion) => ({
          name: shipName(motion.shipId),
          ...at(motion),
          reachM: shipPrefabBinding(db, motion.shipId)?.eva.radiusM,
        })),
    ],
    things: [...thingsOnFloor(ctx, old.stationId)],
    ships: claims.map(({ shipId, berthId, wantedBerthId }) => ({
      name: shipName(shipId),
      berth: berthId || wantedBerthId,
    })),
    lines: [...(db.factoryLine?.by_instance.filter(old.stationId) ?? [])]
      .filter((line) => !planned.has(line.designId))
      .map((line) => ({
        name: line.name,
        deck: readStationDeckId(line.deckId)?.deck ?? 0,
        corners: lineObstacles(line.id, layoutOf(line.layoutJson).layout, [
          line.x,
          line.y,
        ]).flatMap(({ vertices }) => vertices),
      })),
  };
}
/**
 * Whether a station that stays where it is can get another revision now. `why`: what is in the way.
 * Undefined: it moves, or becomes another station, and then nobody may be there.
 */
export function revisionInUse(
  ctx: Context,
  old: Placed,
  next: Placed,
): { peopleOnly: boolean; used: boolean; why?: string } | undefined {
  if (
    old.planId !== next.planId ||
    old.planRevision === next.planRevision ||
    old.systemId !== next.systemId ||
    old.x !== next.x ||
    old.y !== next.y ||
    old.heading !== next.heading
  )
    return undefined;
  const before = stationStructureFor(ctx.db, old),
    after = stationStructureFor(ctx.db, next);
  if (!before || !after) return undefined;
  // Planned machines are validated as fixtures. Only independent production
  // lines have to hold the old room until their operator moves them.
  const use = stationUse(ctx, old, planMachines(before.plan));
  return {
    peopleOnly: onlyPeopleDiffer(before, after),
    used: inUse(use),
    why: whyNotInUse(before, after, use),
  };
}
/** The one check and write of a station's place, plan and stage. The caller has the right to it. */
export function writeStation(ctx: Context, args: Placed) {
  const { db } = ctx;
  if (!/^[a-z0-9][a-z0-9-]{2,62}$/.test(args.stationId))
    fail("Station ID must be 3-63 lower-case letters, digits or '-'");
  // An older revision still loads as the one that ships now, but nobody places it any more.
  const next = stationStructureFor(ctx.db, args)?.plan;
  if (next?.revision !== args.planRevision)
    fail("Unknown station plan revision");
  if (!db.worldSystem.id.find(args.systemId)) fail("Unknown system");
  if (![args.x, args.y, args.heading].every(Number.isFinite))
    fail("Invalid station position");
  if (!STATION_STAGES.some((stage) => stage === args.stage))
    fail("Stage must be off, testers, public or found");
  if (args.name.trim().length < 2 || args.name.length > 64)
    fail("Station name must be 2-64 characters");
  if (
    db.ship.id.find(args.stationId) ||
    db.constructionInstance.id.find(args.stationId)
  )
    fail("Station ID is already used by a ship");
  const old = db.stationPlanHost.stationId.find(args.stationId);
  const other = old && revisionInUse(ctx, old, args);
  if (other?.why) fail(other.why);
  const moved =
    old &&
    !other &&
    (old.planId !== args.planId ||
      old.planRevision !== args.planRevision ||
      old.systemId !== args.systemId ||
      old.x !== args.x ||
      old.y !== args.y ||
      old.heading !== args.heading);
  if (moved && [...db.stationVisit.by_station.filter(args.stationId)].length)
    fail("Someone is on the station");
  if (
    moved &&
    // A ship that was let go flies by itself; its claim ends once it is away.
    [...(db.stationBerthClaim?.by_station.filter(args.stationId) ?? [])].some(
      ({ phase }) => phase !== "departing",
    )
  )
    fail("A ship is docked at the station or on its way to a berth");
  if (
    moved &&
    (old.planId !== args.planId || old.planRevision !== args.planRevision) &&
    [...(db.factoryLine?.by_instance.filter(args.stationId) ?? [])].length
  )
    fail("Take its production lines away first");
  const row = {
    ...args,
    revision: (old?.revision ?? 0n) + 1n,
    updatedMicros: ctx.timestamp.microsSinceUnixEpoch,
  };
  const opens = old
    ? old.stage !== row.stage && old.stage !== "public" && row.stage !== "off"
    : row.stage === "public";
  if (opens) {
    const prior = old && !moved && !other ? old : undefined;
    const why = stageObstruction(db, row, prior);
    if (why) fail(why);
  }
  const install =
    old?.planRevision === args.planRevision && old.planId === args.planId
      ? undefined
      : changePlanMachines(
          ctx,
          args.stationId,
          old ? stationStructureFor(db, old)?.plan : undefined,
          next!,
        );
  if (old) {
    if (old.planId !== row.planId || old.planRevision !== row.planRevision)
      clearSurfaceDamage(db, row.stationId);
    db.stationPlanHost.stationId.update(row);
    // Rows for another revision of the plan are nobody's answer.
    if (old.planRevision !== row.planRevision)
      renewStationSights(db, row.stationId);
  } else db.stationPlanHost.insert(row);
  install?.();
  return { old, row };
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
      visitor: false,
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
/**
 * Put a named character, online or not, on free floor in a room of a station. They must stand free
 * aboard their own ship in the same system, or on this station; that ship stays the one they return to.
 */
export function placeCharacter(
  ctx: Context,
  args: {
    operationId: string;
    characterId: string;
    stationId: string;
    roomId: string;
  },
) {
  requireShipOperator(ctx);
  const { db } = ctx,
    { operationId, characterId, stationId, roomId } = args,
    kind = "place-character",
    request = archiveJson(args);
  if (priorOperation(db, ctx.sender, operationId, kind, request)) return;
  const actor = db.character.id.find(characterId),
    host = db.stationPlanHost.stationId.find(stationId);
  if (!actor) throw new SenderError("Unknown character");
  if (!host) throw new SenderError("Unknown station");
  if (!stationKnownTo(db, host, actor.owner))
    fail("This account may not see the station: add it as a tester first");
  if (!stationStructureFor(db, host)?.rooms.has(roomId)) fail("Unknown room");
  if (isDead(ctx, characterId)) fail("The character is dead");
  requireFree(ctx, actor);
  const before = db.stationVisit.characterId.find(characterId);
  if (before) {
    if (before.stationId !== stationId) fail("They are on another station");
  } else {
    const access = ownedDeckAccess(ctx, actor, actor.shipId);
    if (
      !access ||
      db.constructionLocation.characterId.find(characterId)?.instanceId !==
        actor.shipId
    )
      throw new SenderError("They are not aboard their own ship");
    if (access.motion.systemId !== host.systemId)
      fail("Their ship is in another system");
  }
  if (!placeInStationRoom(ctx, characterId, stationId, roomId))
    fail("No free floor in that room");
  const visit = db.stationVisit.characterId.find(characterId)!,
    after = db.character.id.find(characterId)!;
  db.shipOperatorOperation.insert({
    operationId,
    principal: ctx.sender,
    kind,
    request,
    summaryJson: archiveJson({
      before: {
        shipId: actor.shipId,
        localX: actor.localX,
        localY: actor.localY,
        deck: before?.deck ?? null,
      },
      after: {
        deck: visit.deck,
        localX: after.localX,
        localY: after.localY,
        returnShipId: visit.returnShipId,
      },
    }),
    createdMicros: ctx.timestamp.microsSinceUnixEpoch,
  });
}

// ------------------------------------------------------- arriving and leaving

export function clearControls(ctx: Context, characterId: string) {
  const input = ctx.db.input.characterId.find(characterId);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
      brake: false,
      walkOwedMicros: 0n,
      walkDueMicros: 0n,
      updatedMicros: 0n,
    });
  clearAim(ctx, characterId);
}
/** On their feet, free of every seat, stair, tow and visit. */
export function requireFree(ctx: Context, actor: Actor) {
  const { db } = ctx,
    { id } = actor;
  if (
    db.couchSeat.characterId.find(id) ||
    db.constructionPilotSeat.characterId.find(id) ||
    db.constructionFlightReview.characterId.find(id) ||
    db.station.shipId.find(actor.shipId)?.occupantId === id
  )
    fail("Stand up first");
  if (db.evaBody.characterId.find(id)) fail("Come back inside first");
}
/** freeStationSpot tests up to 49 points without writing a row. Read
 * neighbours once for this search. A later arrival, even in this same
 * reducer, sees the newly occupied spot. */
function taken(
  ctx: Context,
  stationId: string,
  deck: number,
  self: string,
  hangarId: string,
  floor: number,
) {
  const nearby: { x: number; y: number; z: number }[] = [];
  for (const other of stationPeople(ctx, stationId, hangarId))
    if (other.body.id !== self && other.deck === deck)
      nearby.push({ x: other.x, y: other.y, z: other.visit.z });
  return (x: number, y: number, z = floor) =>
    nearby.some(
      (other) =>
        Math.abs(other.z - z) < BODY_HEIGHT_M.standing &&
        Math.hypot(other.x - x, other.y - y) < BODY_SPACING_M,
    );
}
/**
 * Put a character at (or as near as there is room to) a place on a station: for
 * arrivals, stairs, lifts and respawns. False when there is no room there.
 */
export function placeOnStation(
  ctx: Context,
  characterId: string,
  stationId: string,
  at: {
    deck: number;
    x: number;
    y: number;
    hangarId?: string;
    /** Here or not at all, also where somebody stands: the next free place can be behind a wall. */
    exact?: boolean;
    /** Headroom to require for an exact placement (e.g. waking crouched under low stairs). */
    load?: StairLoad;
  },
): boolean {
  const { db } = ctx,
    host = db.stationPlanHost.stationId.find(stationId),
    actor = db.character.id.find(characterId),
    station = host && stationStructureFor(ctx.db, host);
  if (!actor || !station) return false;
  const pad = padUnder(station, at),
    hangarId = pad
      ? at.hangarId || hangarOf(ctx, characterId, stationId, pad)
      : "";
  // A hangar without its ship is nobody's.
  if (pad && !hangarId) return false;
  const spot = freeStationSpot(
    station,
    stationId,
    at.deck,
    stationPassages(ctx, stationId, hangarId),
    at,
    at.exact
      ? undefined
      : taken(
          ctx,
          stationId,
          at.deck,
          characterId,
          hangarId,
          stationDeckElevation(station.plan, at.deck),
        ),
    {
      load:
        at.load ??
        stairLoadOf({
          carryingCrate:
            db.crewCarry?.characterId.find(characterId)?.kind === "crate",
        }),
    },
  );
  if (at.exact && (spot?.x !== at.x || spot.y !== at.y)) return false;
  if (!spot || padUnder(station, { deck: at.deck, ...spot }) !== pad)
    return false;
  const z =
    spot.tread?.z ??
    stationDeckElevation(station.plan, at.deck) +
      (hangarId
        ? hangarStairM(ctx, { stationId, hangarId }, [spot.x, spot.y])
        : 0);
  const old = db.stationVisit.characterId.find(characterId);
  if (old?.stationId === stationId)
    db.stationVisit.characterId.update({
      ...old,
      deck: at.deck,
      z,
      linkId: spot.tread?.linkId ?? "",
      hangarId,
      revision: old.revision + 1n,
    });
  else {
    if (old) return false;
    endAreaReady(db, characterId);
    if (db.inventoryContainerSlotPolicy)
      fitStationHolders(ctx, stationId, station);
    db.stationVisit.insert({
      characterId,
      owner: actor.owner,
      stationId,
      visitId: ctx.newUuidV4().toString(),
      deck: at.deck,
      z,
      linkId: spot.tread?.linkId ?? "",
      hangarId,
      returnShipId: actor.shipId,
      returnX: actor.localX,
      returnY: actor.localY,
      revision: 1n,
    });
    db.constructionLocation.characterId.delete(characterId);
    markShipFlightDirty(ctx, actor.shipId);
  }
  saveCharacter(ctx, {
    ...actor,
    shipId: stationId,
    localX: spot.x,
    localY: spot.y,
    sprinting: false,
  });
  carryAcross(ctx, characterId);
  if (!old) settlePassengerAshore(ctx, characterId);
  clearControls(ctx, characterId);
  placedHere(
    ctx,
    characterId,
    stationId,
    station.roomAt(at.deck, spot.x, spot.y)?.id,
  );
  startOutlook(ctx, characterId);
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
    station = host && stationStructureFor(ctx.db, host),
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
/** Public clinic or arrival room to fall back to when in-place wake has no reachable floor. */
function stationArrivalRoom(plan: StationPlan): string | undefined {
  const publicRoom = (r: StationPlan["rooms"][number]) =>
    !r.secret && r.access === "public" && !r.area && r.kind === "room";
  return (
    plan.rooms.find(
      (r) => (r.district === "medical" || r.id === "clinic") && publicRoom(r),
    )?.id ??
    plan.rooms.find((r) => r.district === "arrivals" && publicRoom(r))?.id ??
    plan.berths
      .filter((b) => !b.hangar)
      .map((b) => plan.rooms.find((r) => r.id === b.room))
      .find((r) => r && publicRoom(r))?.id ??
    plan.rooms.find((r) => r.deck === stationDockDeck(plan) && publicRoom(r))
      ?.id ??
    plan.rooms.find(publicRoom)?.id
  );
}
/** Who dies on a station wakes up in its medical room, if it has one. */
export function wakeOnStation(ctx: Context, characterId: string) {
  const visit = ctx.db.stationVisit?.characterId.find(characterId),
    host = visit && ctx.db.stationPlanHost.stationId.find(visit.stationId),
    station = host && stationStructureFor(ctx.db, host),
    room = station?.plan.rooms.find(({ district }) => district === "medical");
  if (!visit) return;
  if (room && placeInStationRoom(ctx, characterId, visit.stationId, room.id))
    return;
  // Stations without a medical room (e.g. Nelcynda) wake in place. Never trap
  // a standing body under low stairs: keep crouched where crouching fits, or
  // shift to a reachable free spot in the same room, else the station's
  // ordinary arrival/clinic room — never across a wall into another room.
  if (!fitsStationStairs(ctx, characterId, "standing")) {
    if (fitsStationStairs(ctx, characterId, "crouched")) {
      keepCrouched(ctx, characterId);
      return;
    }
    const actor = ctx.db.character.id.find(characterId),
      place = actor && stationPlace(ctx, actor),
      spot =
        actor &&
        place &&
        escapeLowStairs(ctx, place, undefined, [actor.localX, actor.localY]);
    if (
      spot &&
      placeOnStation(ctx, characterId, visit.stationId, {
        deck: visit.deck,
        x: spot.position[0],
        y: spot.position[1],
        exact: true,
        load: spot.crouched ? "crouched" : "standing",
      })
    ) {
      if (spot.crouched) keepCrouched(ctx, characterId);
      return;
    }
    const arrival = station && stationArrivalRoom(station.plan);
    if (
      !arrival ||
      !placeInStationRoom(ctx, characterId, visit.stationId, arrival)
    )
      keepCrouched(ctx, characterId);
  }
}
export const poseOf = (host: Pick<Host, "x" | "y" | "heading">) => ({
  x: host.x,
  y: host.y,
  vx: 0,
  vy: 0,
  heading: host.heading,
  omega: 0,
});
/** People used to be put on a station from their ship. A page that still offers it is told how to
 * come aboard now (#772). */
export function enterStation(_ctx: Context, _args: { stationId: string }) {
  fail(
    "Dock at the station, or cross over in a space suit. Reload the page if you do not see how",
  );
}
/** The shuttle from a berth board of the station to the deck of the ship you came from. */
export function leaveStation(ctx: Context) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    visit = actor && db.stationVisit.characterId.find(actor.id);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  if (!visit) return;
  const host = db.stationPlanHost.stationId.find(visit.stationId),
    plan = host && stationStructureFor(db, host)?.plan;
  // Without a plan there is no board to go to, and nobody may be stuck.
  if (
    plan &&
    !shuttleStop(plan, { deck: visit.deck, x: actor.localX, y: actor.localY })
  )
    fail("The shuttle to your ship leaves from the departures boards");
  requireFree(ctx, actor);
  if (!returnToShip(ctx, actor.id))
    fail("Your ship has no room for you, or is not there any more");
}
/**
 * From the station to a ship's deck. Without `to` they return to the ship and
 * place they came from; docking gives the ship at the collar and the hatch.
 * Only their own ship unless a walk through an open hatch has already
 * checked a live passenger grant and the visitor's own route home.
 */
export function returnToShip(
  ctx: Context,
  characterId: string,
  to?: {
    shipId: string;
    x: number;
    y: number;
    boarding?: Extract<BoardingAuthorityResult, { ok: true }>;
  },
): boolean {
  const { db } = ctx,
    actor = db.character.id.find(characterId),
    visit = db.stationVisit.characterId.find(characterId);
  if (!actor || !visit) return false;
  const shipId = to?.shipId ?? visit.returnShipId;
  if (!to?.boarding) followShip(ctx, characterId, shipId);
  const access =
    to?.boarding?.access ??
    ownedDeckAccess(ctx, { ...actor, shipId: visit.returnShipId }, shipId);
  if (!access) return false;
  const place = {
    characterId,
    visitId: visit.visitId,
    instanceId: access.instance.id,
    deckId: access.deck.id,
    returnShipId: "",
    returnX: 0,
    returnY: 0,
    gantryVisit: "",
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
    to?.boarding?.homeAccess,
    visit,
  );
  clearControls(ctx, characterId);
  giveRescueSuit(ctx, characterId);
  return true;
}

// ------------------------------------------------------------------- walking

type StationStep = {
  dx: number;
  dy: number;
  sprint: boolean;
  stairLoad?: StairLoad;
};
/** Doors, lifts and gates do not change inside a batch of walk sweeps.
 * Each body still asks for collision at its exact position. Hangars use
 * their own ship and stairs and never use these shared passages. */
export type WalkPassages = Map<string, ReturnType<typeof stationPassages>>;
export interface WalkBatch {
  passages: WalkPassages;
  save: (row: Actor) => void;
  live?: Map<string, StationLive>;
  hasBerthed?: Map<string, boolean>;
}

/** One step of at most 50 ms. False: this character is not on a station. */
export function stepStationActor(
  ctx: Context,
  actor: Actor,
  command: StationStep,
  seconds: number,
  /** Asked instead of walking: a way over an obstacle. */
  over?: StepOver,
  batch?: WalkBatch,
): boolean {
  if (!ctx.db.stationVisit?.characterId.find(actor.id)) return false;
  const place = stationPlace(ctx, actor);
  if (!place || (over && place.visit.linkId)) return true;
  let ways;
  let live: StationLive | undefined;
  if (batch && !place.hangarId) {
    ways = batch.passages.get(place.stationId);
    if (!ways) {
      ways = stationPassages(ctx, place.stationId);
      batch.passages.set(place.stationId, ways);
    }
    if (batch.live) {
      live = batch.live.get(place.stationId);
      if (!live) {
        live = stationLive(ctx, place.stationId);
        batch.live.set(place.stationId, live);
      }
    }
  }
  const result = sweepStation(
    ctx,
    actor,
    place,
    ways,
    command,
    seconds,
    over,
    live,
  );
  if (result) {
    if (result.row !== actor) {
      if (batch) batch.save(result.row);
      else saveCharacter(ctx, result.row);
    }
    if (result.next) {
      const { visit } = place,
        { next } = result,
        { hangarId } = next;
      ctx.db.stationVisit.characterId.update({
        ...visit,
        ...next,
        revision:
          next.deck === visit.deck && hangarId === place.hangarId
            ? visit.revision
            : visit.revision + 1n,
      });
      // Onto a stair, into a lift, a hangar or to another deck: they see other rooms from the same spot.
      if (
        next.deck !== visit.deck ||
        next.linkId !== visit.linkId ||
        hangarId !== place.hangarId
      )
        syncStationSight(ctx.db, ctx.db.character.id.find(actor.id)!);
    }
  }
  return true;
}

/** A late step may owe the same walker many sweeps. Without an EVA exit or
 * a ship to board there is no other reader of the intermediate positions.
 * Stop before a visit change and let the ordinary path handle that sweep. */
export function walkStationFloor(
  ctx: Context,
  actor: Actor,
  command: StationStep,
  micros: bigint,
  batch: WalkBatch,
) {
  const place = stationPlace(ctx, actor);
  if (
    !place ||
    place.hangarId ||
    place.station.plan.id === "home-pad" ||
    place.visit.linkId ||
    ctx.db.constructionLocation.characterId.find(actor.id)
  )
    return micros;
  if (place.deck === stationDockDeck(place.station.plan)) {
    let hasShips = batch.hasBerthed?.get(place.stationId);
    if (hasShips === undefined) {
      hasShips = berthedShips(ctx.db, place.stationId).length > 0;
      batch.hasBerthed?.set(place.stationId, hasShips);
    }
    if (hasShips) return micros;
  }
  let ways = batch.passages.get(place.stationId);
  if (!ways) {
    ways = stationPassages(ctx, place.stationId);
    batch.passages.set(place.stationId, ways);
  }
  let live = batch.live?.get(place.stationId);
  if (!live) {
    live = stationLive(ctx, place.stationId);
    batch.live?.set(place.stationId, live);
  }
  let current = actor;
  while (micros > 0n) {
    const step = micros < WALK_STEP_MICROS ? micros : WALK_STEP_MICROS;
    const result = sweepStation(
      ctx,
      current,
      place,
      ways,
      command,
      Number(step) / 1e6,
      undefined,
      live,
    );
    if (result?.next) break;
    const prev = current;
    current = result?.row ?? current;
    if (current.localX === prev.localX && current.localY === prev.localY) {
      micros = 0n;
      break;
    }
    micros -= step;
  }
  if (current !== actor) batch.save(current);
  return micros;
}

/** Inside of the hatch behind which this place is. */
function behindHatch(
  { station: { plan }, deck }: NonNullable<ReturnType<typeof stationPlace>>,
  [x, y]: readonly [number, number],
) {
  const hatch = hatchBehind(plan, { deck, x, y });
  return hatch && hatchFront(plan, hatch);
}
/** Nearest free floor in the same room, reachable on foot from `[x, y]`.
 * Prefers full standing headroom; falls back to crouched headroom only when
 * no standing spot is reachable within the search rings. */
function escapeLowStairs(
  ctx: Context,
  place: NonNullable<ReturnType<typeof stationPlace>>,
  ways: ReturnType<typeof stationPassages> | undefined,
  [x, y]: readonly [number, number],
  maxRing = 8,
): { position: [number, number]; crouched: boolean } | undefined {
  const room = place.station.roomAt(place.deck, x, y)?.id;
  if (!room) return undefined;
  const standingFrame = stationFrame(ctx, place, undefined, ways, "standing");
  const crouchedFrame = stationFrame(ctx, place, undefined, ways, "crouched");
  const from = {
    shipId: place.stationId,
    deckId: crouchedFrame.deckId,
    position: [x, y] as [number, number],
  };
  const maxDist = maxRing * 0.5 + 0.01;
  const search = (reachFrame: typeof crouchedFrame) => {
    let crouched: [number, number] | undefined;
    for (let ring = 1; ring <= maxRing; ring++)
      for (let n = 0; n < 16; n++) {
        const px = x + ring * 0.5 * Math.cos((n * Math.PI) / 8),
          py = y + ring * 0.5 * Math.sin((n * Math.PI) / 8);
        if (place.station.roomAt(place.deck, px, py)?.id !== room) continue;
        const to = {
          shipId: place.stationId,
          deckId: crouchedFrame.deckId,
          position: [px, py] as [number, number],
        };
        if (!canReachOnDeck(reachFrame, from, to, maxDist)) continue;
        if (
          stationHeadroom(
            place.station,
            { deck: place.deck, x: px, y: py },
            "standing",
          ) &&
          canOccupyDeck(standingFrame, to, STATION_BODY_RADIUS_M)
        )
          return { position: [px, py] as [number, number], crouched: false };
        if (
          !crouched &&
          stationHeadroom(
            place.station,
            { deck: place.deck, x: px, y: py },
            "crouched",
          ) &&
          canOccupyDeck(crouchedFrame, to, STATION_BODY_RADIUS_M)
        )
          crouched = [px, py];
      }
    return crouched ? { position: crouched, crouched: true } : undefined;
  };
  return (
    search(crouchedFrame) ??
    search({
      ...crouchedFrame,
      segments: crouchedFrame.segments.filter(
        ({ id }) => !id.startsWith("under:") && !id.startsWith("gantry:"),
      ),
    })
  );
}
function sweepStation(
  ctx: Context,
  actor: Actor,
  place: NonNullable<ReturnType<typeof stationPlace>>,
  ways: ReturnType<typeof stationPassages> | undefined,
  command: StationStep,
  seconds: number,
  over?: StepOver,
  live?: StationLive,
) {
  const position: [number, number] = [actor.localX, actor.localY],
    start = { shipId: place.stationId, deckId: place.deckId, position };
  const requestedLoad: StairLoad = command.stairLoad ?? "standing";
  let effectiveLoad: StairLoad = requestedLoad;
  // Never trap someone who lost crouch (or had stairs placed over them) in a
  // crouch-only space, and never let them walk through the low steps from below.
  if (
    !place.visit.linkId &&
    requestedLoad !== "crouched" &&
    !stationHeadroom(
      place.station,
      { deck: place.deck, x: actor.localX, y: actor.localY },
      requestedLoad,
    )
  ) {
    if (
      stationHeadroom(
        place.station,
        { deck: place.deck, x: actor.localX, y: actor.localY },
        "crouched",
      )
    ) {
      effectiveLoad = "crouched";
      if (requestedLoad === "standing") keepCrouched(ctx, actor.id);
    }
  }
  const frame = withoutPenetratedObstacles(
    stationFrame(
      ctx,
      place,
      { x: actor.localX, y: actor.localY },
      ways,
      effectiveLoad,
    ),
    position,
    STATION_BODY_RADIUS_M,
  );
  // Like a ship deck: an unsupported body stays where it is. One that is a little inside a wall
  // comes out of it first, and one whose collar is gone with its ship stands inside of the hatch.
  const free = canOccupyDeck(frame, start, STATION_BODY_RADIUS_M);
  let out: readonly [number, number] | undefined;
  if (!free) {
    out = outOfWall(frame, position) ?? behindHatch(place, position);
    if (
      !out &&
      !place.visit.linkId &&
      !stationHeadroom(
        place.station,
        { deck: place.deck, x: actor.localX, y: actor.localY },
        "crouched",
      )
    ) {
      const escaped = escapeLowStairs(ctx, place, ways, position);
      if (escaped) {
        out = escaped.position;
        if (escaped.crouched) keepCrouched(ctx, actor.id);
      }
    }
  }
  if (!free && !out) return;
  const norm = Math.max(1, Math.hypot(command.dx, command.dy)),
    reach =
      ((command.sprint ? SPRINT_SPEED_MPS : WALK_SPEED_MPS) * seconds) / norm;
  const to =
    out ??
    (over
      ? over(frame, position)
      : walkDeckCircle(
          frame,
          start,
          [command.dx * reach, command.dy * reach],
          STATION_BODY_RADIUS_M,
        ).position);
  if (!to) return;
  const [localX, localY] = to;
  if (
    over &&
    (!stationHeadroom(place.station, place, "loaded") ||
      !stationHeadroom(
        place.station,
        { deck: place.deck, x: localX, y: localY },
        "loaded",
      ))
  )
    return;
  // Through the inner door of the lock everybody comes into the hangar of their own ship.
  const pad = padUnder(place.station, {
      deck: place.deck,
      x: localX,
      y: localY,
    }),
    hangarId = !pad
      ? ""
      : place.hangarId || hangarOf(ctx, actor.id, place.stationId, pad);
  if (pad && !hangarId) return;
  const moved = localX !== actor.localX || localY !== actor.localY,
    sprinting = command.sprint && moved;
  const row =
    moved || sprinting !== actor.sprinting
      ? { ...actor, localX, localY, sprinting }
      : actor;
  const next = {
      ...(live && !place.hangarId
        ? settleOnWays(ctx, place, { x: localX, y: localY }, live)
        : settleOnStation(ctx, place, { x: localX, y: localY })),
      hangarId,
    },
    { visit } = place;
  if (
    next.deck !== visit.deck ||
    next.z !== visit.z ||
    next.linkId !== visit.linkId ||
    hangarId !== place.hangarId
  ) {
    return { row, next };
  }
  return { row };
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
    .map(({ updatedMicros: _, ...host }) => ({
      ...host,
      // Read the installed finish after the sight check. A refit updates the
      // core's revision even when the hangar is occupied and cannot be moved.
      paint:
        host.planId === HOME_PAD_PLAN.id
          ? (shipPrefabBinding(ctx.db, coreOfPad(host.stationId))?.doc.theme ??
            "industrial")
          : host.factionId,
      // Only after the existing station sight check. No cargo, sources or attackers.
      routes: deliveriesOf(ctx, host.stationId).map(
        ({ route, lastRaid, previousRaid }) => ({
          route,
          lastRaid,
          previousRaid,
        }),
      ),
    }));
}

/**
 * One-time immutable published station plan document for a client that can see
 * a live station using `(planId, planRevision)`, or for a developer with
 * inspect/design rights. Returns `""` when not visible or not a published
 * developer revision.
 */
export function publishedStationPlanForCaller(
  ctx: Context,
  args: { planId: string; planRevision: number },
): string {
  const rights = developerRights(ctx);
  const canonical = findPublishedStationBlueprint(
    ctx.db,
    args.planId,
    args.planRevision,
  );
  if (!canonical) return "";
  if (
    rights.includes("developer.inspect") ||
    rights.includes("developer.design")
  ) {
    return canonical;
  }
  const visible = visibleStations(ctx);
  if (
    visible.some(
      (host) =>
        host.planId === args.planId && host.planRevision === args.planRevision,
    )
  ) {
    return visitorStationShell(canonical);
  }
  return "";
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
          hangarId: visit.hangarId ?? "",
        },
      ]
    : [];
}
/** Tells staff that they are staff; the reducers check it again. */
export function ownStationRole(ctx: ReadContext) {
  return ownStationVisit(ctx)
    .filter(() => stationStaff(ctx.db, ctx.sender))
    .map(({ characterId, stationId }) => ({
      characterId,
      stationId,
      role: "staff",
    }));
}
/** World point of a place on a station, for the space view and for docking. */
export const stationToWorld = (host: Host, at: { x: number; y: number }) =>
  shipToWorld(poseOf(host), [at.x, at.y]);
