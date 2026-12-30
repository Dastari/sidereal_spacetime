import { SHIP_RIGHT } from "@sidereal/sim/passenger-admission";
import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  isStationActorRole,
  isStationAdmissionSource,
} from "@sidereal/sim/station-hosting";
import { hasGameReadAccess } from "./game-read-access";
import { activeCharacterFor } from "./active-character";
import { sharedCrew } from "./crew-passes";
import { crewInRoom, crewRow, isSeenFrom, personOf } from "./crew-spots";
import { supportedBody } from "./character-place";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { createConstructionStandingSupport } from "./construction-standing-support";
import {
  isBodyVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import { stationPeopleSeenFromSpace } from "./station-outside";
import {
  stationPeople,
  stationPlace,
  stationSight,
  visitDeckId,
} from "./station-visit";
import { stationSeenAt } from "./station-ways";
type Context = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
type StationInstanceRow = NonNullable<
  ReturnType<Context["db"]["stationInstance"]["stationId"]["find"]>
>;
type StationVisitorAdmissionRow = NonNullable<
  ReturnType<Context["db"]["stationVisitorAdmission"]["characterId"]["find"]>
>;

export interface StationVisitorAccess {
  readonly readInterior: boolean;
  readonly walkDeck: boolean;
  readonly station?: StationInstanceRow;
  readonly admission?: StationVisitorAdmissionRow;
}

/**
 * Single-source-of-truth authoritative check for admitted space-station visitors (#246).
 *
 * Fail-closed on partial mock databases without station tables, retired/unauthenticated
 * callers, deactivated or flight-bound instances, mismatched visits, or active EVA.
 * Views omit `nowMicros` (matching `acceptedPassengerAccess`); reducer/tick callers supply
 * `ctx.timestamp.microsSinceUnixEpoch` so expired sessions cannot walk.
 */
export function acceptedStationVisitorAccess(
  ctx: Context,
  characterId: string,
  nowMicros?: bigint,
): StationVisitorAccess {
  const denied: StationVisitorAccess = {
    readInterior: false,
    walkDeck: false,
  };
  const db = ctx.db as Partial<Context["db"]>;
  if (
    !db.stationVisitorAdmission?.characterId ||
    !db.stationInstance?.stationId ||
    !db.character?.id ||
    !db.constructionLocation?.characterId ||
    !db.constructionInstance?.id ||
    !db.constructionDeck?.id ||
    !db.authSession?.by_owner
  )
    return denied;

  const actor = db.character.id.find(characterId);
  if (!actor || !actor.connected || !actor.owner.isEqual(ctx.sender))
    return denied;

  let liveGame = false;
  if (nowMicros === undefined) {
    liveGame = hasGameReadAccess(
      db as unknown as Parameters<typeof hasGameReadAccess>[0],
      ctx.sender,
    );
  } else if (!db.retiredIdentity?.source?.find(ctx.sender)) {
    let sessions = 0;
    for (const s of db.authSession.by_owner.filter(ctx.sender)) {
      if (++sessions > 64) return denied;
      if (s.game && s.expiresMicros > nowMicros) liveGame = true;
    }
  }
  if (!liveGame) return denied;

  const admission = db.stationVisitorAdmission.characterId.find(characterId);
  if (
    !admission ||
    !admission.owner.isEqual(ctx.sender) ||
    !isStationActorRole(admission.role) ||
    !isStationAdmissionSource(admission.admittedVia)
  )
    return denied;

  const station = db.stationInstance.stationId.find(admission.stationId);
  if (
    !station ||
    station.lifecycle !== "active" ||
    station.constructionInstanceId !== admission.constructionInstanceId
  )
    return denied;

  // Hosted stations are strictly static non-flight instances.
  if (
    db.constructionFlightBinding?.shipId?.find(station.constructionInstanceId)
  )
    return denied;

  if (actor.shipId !== admission.constructionInstanceId) return denied;

  const location = db.constructionLocation.characterId.find(characterId);
  if (
    !location ||
    location.instanceId !== admission.constructionInstanceId ||
    location.visitId !== admission.visitId
  )
    return denied;

  const instance = db.constructionInstance.id.find(
    admission.constructionInstanceId,
  );
  const deck = db.constructionDeck.id.find(location.deckId);
  if (!instance || !deck || deck.instanceId !== instance.id) return denied;

  if (db.evaBody?.characterId?.find(characterId)) return denied;

  const vitals = db.characterVitals?.characterId?.find(characterId);
  const alive = !vitals || vitals.state === "active";

  return {
    readInterior: true,
    walkDeck: actor.connected && alive,
    station,
    admission,
  };
}
function currentActor(ctx: Context) {
  const found = activeCharacterFor(ctx.db, ctx.sender);
  return found?.connected && found.owner.isEqual(ctx.sender)
    ? found
    : undefined;
}
export const passengerGrantProjection = t.row("PassengerAdmission", {
  id: t.string().primaryKey(),
  shipId: t.string(),
  granteeId: t.string(),
  deckId: t.string(),
  instanceRevision: t.u64(),
  expiresMicros: t.u64(),
  revision: t.u64(),
  issuedByYou: t.bool(),
  rights: t.u8(),
  oneVisit: t.bool(),
  endWithOwner: t.bool(),
  accepted: t.bool(),
  person: t.string(),
  shipName: t.string(),
  duty: t.string(),
  pilotName: t.string(),
  gunnerNames: t.array(t.string()),
});
/** Aboard we share names at the controls, never a roster of invitations,
 * character ids or the positions of the people on the other side of a wall. */
function onDuty(ctx: Context, shipId: string) {
  const occupant = ctx.db.station.shipId.find(shipId)?.occupantId;
  const pilot =
    occupant && ctx.db.constructionPilotSeat.characterId.find(occupant);
  const pilotName =
    pilot && !pilot.recoveryRequested
      ? (ctx.db.character.id.find(occupant!)?.name ?? "")
      : "";
  const gunnerNames: string[] = [];
  for (const visit of ctx.db.constructionPassengerVisit.by_ship.filter(
    shipId,
  )) {
    if (visit.recoveryReason) continue;
    const seat = ctx.db.couchSeat.characterId.find(visit.characterId);
    if (!seat) continue;
    const binding = ctx.db.constructionInteractionBinding.objectId.find(
      seat.objectId,
    );
    if (!binding || binding.recoveryRequested || binding.instanceId !== shipId)
      continue;
    const pass = ctx.db.constructionPassengerGrant.id.find(visit.grantId);
    if (
      !pass ||
      !(pass.rights & SHIP_RIGHT.guns) ||
      pass.revision !== visit.grantRevision
    )
      continue;
    const person = ctx.db.character.id.find(visit.characterId);
    if (person?.connected) gunnerNames.push(person.name);
  }
  return { pilotName, gunnerNames };
}
/** Owner sees their invitations; recipient sees only invitations naming their
 * current character. No account identity, documents or control grants leak. */
export function ownPassengerGrants(ctx: Context) {
  const a = currentActor(ctx);
  if (!a) return [];
  const out = new Map<
    string,
    import("spacetimedb/server").Infer<typeof passengerGrantProjection>
  >();
  const duties = new Map<string, ReturnType<typeof onDuty>>();
  let count = 0;
  for (const rows of [
    ctx.db.constructionPassengerGrant.by_owner.filter(ctx.sender),
    ctx.db.constructionPassengerGrant.by_grantee.filter(ctx.sender),
  ])
    for (const g of rows) {
      if (++count > 512) return [];
      const own = g.owner.isEqual(ctx.sender),
        recipient = g.granteeOwner.isEqual(ctx.sender) && g.granteeId === a.id;
      if (!own && !recipient) continue;
      const person = ctx.db.character.id.find(g.granteeId),
        ship = ctx.db.ship.id.find(g.shipId);
      if (
        !person?.owner.isEqual(g.granteeOwner) ||
        !ship?.owner.isEqual(g.owner)
      )
        continue;
      const aboard =
        ctx.db.constructionPassengerVisit.characterId.find(g.granteeId)
          ?.grantId === g.id;
      if (
        (own ||
          (aboard &&
            !!g.rights &&
            acceptedPassengerAccess(ctx, a.id).readInterior)) &&
        !duties.has(g.shipId)
      )
        duties.set(g.shipId, onDuty(ctx, g.shipId));
      out.set(g.id, {
        ...(duties.get(g.shipId) ?? { pilotName: "", gunnerNames: [] }),
        person: person.name,
        shipName: ship.name,
        rights: g.rights ?? 0,
        oneVisit: !!g.oneVisit,
        endWithOwner: !!g.endWithOwner,
        accepted: !!g.accepted,
        duty: !aboard
          ? ""
          : g.rights & SHIP_RIGHT.fly &&
              ctx.db.station.shipId.find(g.shipId)?.occupantId ===
                g.granteeId &&
              !ctx.db.constructionPilotSeat.characterId.find(g.granteeId)
                ?.recoveryRequested
            ? "Helm"
            : g.rights & SHIP_RIGHT.guns &&
                ctx.db.couchSeat.characterId.find(g.granteeId)
              ? "Guns"
              : "Aboard",
        id: g.id,
        shipId: g.shipId,
        granteeId: g.granteeId,
        deckId: g.deckId,
        instanceRevision: g.instanceRevision,
        expiresMicros: g.expiresMicros,
        revision: g.revision,
        issuedByYou: own,
      });
    }
  return [...out.values()];
}
export const passengerVisitProjection = t.row("PassengerVisitStatus", {
  characterId: t.string().primaryKey(),
  shipId: t.string(),
  deckId: t.string(),
  visitId: t.string(),
  grantId: t.string(),
  revision: t.u64(),
  admitted: t.bool(),
  recoveryReason: t.string(),
});
export function ownPassengerVisit(ctx: Context) {
  const a = currentActor(ctx),
    v = a && ctx.db.constructionPassengerVisit.characterId.find(a.id);
  if (!a || !v?.owner.isEqual(ctx.sender)) return [];
  return [
    {
      characterId: a.id,
      shipId: v.shipId,
      deckId: v.deckId,
      visitId: v.visitId,
      grantId: v.grantId,
      revision: v.revision,
      admitted: acceptedPassengerAccess(ctx, a.id).readInterior,
      recoveryReason: v.recoveryReason,
    },
  ];
}
export const passengerInteriorProjection = t.row("PassengerInteriorShip", {
  shipId: t.string().primaryKey(),
  name: t.string(),
  characterId: t.string(),
  instanceId: t.string(),
  deckId: t.string(),
  instanceRevision: t.u64(),
  flightStatus: t.string(),
  flightReason: t.string(),
});
/** Narrow ship identity for the client while ownShips stays strictly owned. */
export function currentPassengerInterior(ctx: Context) {
  const a = currentActor(ctx);
  if (!a || !acceptedPassengerAccess(ctx, a.id).readInterior) return [];
  const s = ctx.db.ship.id.find(a.shipId)!,
    i = ctx.db.constructionInstance.id.find(a.shipId)!,
    v = ctx.db.constructionPassengerVisit.characterId.find(a.id)!;
  const c = ctx.db.constructionFlightCompiled.shipId.find(i.id),
    pending = !!ctx.db.constructionFlightDirty.shipId.find(i.id);
  return [
    {
      shipId: s.id,
      name: s.name,
      characterId: a.id,
      instanceId: i.id,
      deckId: v.deckId,
      instanceRevision: i.revision,
      flightStatus: pending ? "pending" : (c?.status ?? "pending"),
      flightReason: pending || !c ? "flight-compilation-pending" : c.reason,
    },
  ];
}
export const interiorCrewProjection = t.row("InteriorCrew", {
  characterId: t.string().primaryKey(),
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
  /** Always "none" and empty. Nobody reads these two, but a public view keeps its columns (#664). */
  operatorPoseState: t.string(),
  operatorSnapshot: t.option(t.string()),
});
const support = createConstructionStandingSupport();
/**
 * The bodies the current actor may see: characters standing on the actor's own current deck of the
 * ship or hosted station the actor is aboard, when the actor holds owned, accepted-passenger, or
 * admitted-station-visitor interior access there.
 * Returns undefined when the viewer has no valid interior scope. Membership comes from accepted
 * locations, so other decks' moving character rows do not invalidate this deck's crew.
 * Shared by every crew projection so they can never disagree about who is visible.
 */
export function visibleInteriorBodies(ctx: Context, needSupport = true) {
  const a = currentActor(ctx),
    onStation = a && visibleStationBodies(ctx, a);
  if (onStation) return onStation;
  const l = a && ctx.db.constructionLocation.characterId.find(a.id);
  if (
    !a ||
    !l ||
    (!ownedGameShipAccess(ctx, a.shipId, l.deckId).readInterior &&
      !acceptedPassengerAccess(ctx, a.id).readInterior &&
      !acceptedStationVisitorAccess(ctx, a.id).readInterior)
  )
    return undefined;
  const instance = ctx.db.constructionInstance.id.find(a.shipId),
    deck = ctx.db.constructionDeck.id.find(l.deckId);
  if (!instance || !deck || deck.instanceId !== instance.id) return undefined;
  // The owner sees the whole deck. Only standing support on a raised walk
  // needs a position here (character-place.ts).
  const visibility = instance.owner.isEqual(ctx.sender)
    ? undefined
    : resolveInteriorVisibility(ctx, a, instance, deck);
  const deckElevationValid = Number.isFinite(deck.elevation);
  const bodies = [];
  for (const location of ctx.db.constructionLocation.by_instance.filter(
    instance.id,
  )) {
    if (location.instanceId !== instance.id || location.deckId !== deck.id)
      continue;
    const body = ctx.db.character.id.find(location.characterId);
    if (!body || body.shipId !== instance.id) continue;
    if (
      visibility &&
      body.id !== a.id &&
      !isBodyVisible(ctx, visibility, body, instance, deck)
    )
      continue;
    if (!needSupport && !location.gantryVisit) {
      const placed =
        (body as { placed?: boolean }).placed ??
        (Number.isFinite(body.localX) && Number.isFinite(body.localY));
      if (!placed || !deckElevationValid) continue;
      bodies.push({ body, location, standingElevationM: 0 });
      continue;
    }
    try {
      const standingElevationM = support({
        actor: supportedBody(body, location.gantryVisit),
        location,
        instance,
        deck,
      });
      bodies.push({ body, location, standingElevationM });
    } catch {
      // Invalid support belongs to this body only. Both projections omit it without
      // clearing the valid crowd or exposing a stale alternate-frame transform.
      continue;
    }
  }
  return { actor: a, instance, deck, bodies };
}
/** The same for a plan station (#490): bodies in the rooms the actor can see,
 * also on the deck below through a hole. Each body carries its own deck id. */
function visibleStationBodies(
  ctx: Context,
  a: NonNullable<ReturnType<typeof currentActor>>,
) {
  const place = stationPlace(ctx, a);
  if (!place) return undefined;
  const bodies = [];
  // Who is in sight is remembered for each person (#1858), so positions are read by the views that
  // show them.
  let sight: ReturnType<typeof stationSight> | undefined;
  for (const person of stationPeople(ctx, place.stationId, place.hangarId))
    if (
      person.body.id === a.id ||
      (sight ??= stationSight(ctx, place)).seesPerson(person)
    )
      bodies.push(personOf(place.stationId, person));
  return { actor: a, instance: undefined, deck: undefined, bodies };
}
/** The bodies of `visibleInteriorBodies` and, from space, the people behind the
 * open glass of a station nearby. Those belong to another place: their `shipId`
 * is the station. For drawing people only, never for reach, aim or items. */
export function visibleBodiesToDraw(ctx: Context, needSupport = true) {
  const inside = visibleInteriorBodies(ctx, needSupport),
    actor = inside?.actor ?? currentActor(ctx);
  if (!actor) return undefined;
  const outside = stationPeopleSeenFromSpace(ctx);
  return inside
    ? { ...inside, bodies: [...inside.bodies, ...outside] }
    : { actor, instance: undefined, deck: undefined, bodies: outside };
}
/** Current same-deck bodies only; never account identities or inventory. Retained
 * disconnected/recovering bodies remain physically present and visible to crew. */
export function currentInteriorCrew(ctx: Context) {
  const onStation = stationCrew(ctx);
  if (onStation) return onStation;
  const visible = visibleBodiesToDraw(ctx);
  return visible ? crewRows(ctx, visible.bodies) : [];
}
/** Where somebody on a station looks and which rooms come to them through shared lists. Undefined: not
 * on a station, or their own rows are not there yet. */
function stationOutlook(ctx: Context, looks: boolean) {
  const a = ctx.db.crewSpotRoom && currentActor(ctx),
    place = a && stationPlace(ctx, a);
  if (!place || !stationSeenAt(ctx, place)) return undefined;
  const sight = stationSight(ctx, place),
    shared = sharedCrew(ctx, looks);
  return {
    actor: a,
    place,
    shared,
    rooms: [...sight.rooms].filter((room) => !shared?.has(room)),
    /** Those in no single room, in sight: on stairs, in lifts, in doorways, in the own hangar of a ship. */
    *apart() {
      const { stationId } = place;
      for (const row of ctx.db.stationSeen.by_shared.filter([stationId, ""])) {
        const { characterId } = row,
          seenFrom = shared && (JSON.parse(row.seenRoomsJson) as string[]);
        if (
          seenFrom &&
          isSeenFrom(
            ctx.db,
            characterId,
            seenFrom.filter((room) => shared.has(room)),
          )
        )
          continue;
        const visit = ctx.db.stationVisit.characterId.find(characterId);
        if (
          visit?.stationId !== stationId ||
          (visit.hangarId && visit.hangarId !== place.hangarId)
        )
          continue;
        const body = ctx.db.character.id.find(characterId);
        if (body?.shipId !== stationId) continue;
        const person = {
          body,
          visit,
          deck: visit.deck,
          get x() {
            return body.localX;
          },
          get y() {
            return body.localY;
          },
        };
        if (characterId === a.id || sight.seesPerson(person)) yield person;
      }
    },
  };
}
/** The same people as `visibleBodiesToDraw`, from the finished rows of the rooms in sight. */
function stationCrew(ctx: Context) {
  const outlook = stationOutlook(ctx, false);
  if (!outlook) return undefined;
  const { stationId } = outlook.place;
  return [
    ...outlook.rooms.flatMap((room) => [
      ...crewInRoom(ctx.db, stationId, room),
    ]),
    ...crewRows(
      ctx,
      [...outlook.apart()].map((person) => personOf(stationId, person)),
    ),
  ];
}
/** The same people as `visibleBodiesToDraw`, but without those whose looks, actions and effects come
 * through the shared lists of the room, and without where they stand. */
export function bodiesToTell(
  ctx: Context,
  /** `fight`: never those behind the glass of a station, and always the caller, who may know more of themselves. */
  what: "looks" | "fight",
) {
  const outlook = stationOutlook(ctx, true);
  if (!outlook)
    return what === "looks"
      ? visibleBodiesToDraw(ctx, false)
      : visibleInteriorBodies(ctx, false);
  const { actor, place } = outlook,
    { stationId } = place;
  const bodies: {
    body: { id: string; shipId: string };
    location: { deckId: string };
  }[] = [];
  for (const room of outlook.rooms)
    for (const { characterId } of ctx.db.stationSeen.by_shared.filter([
      stationId,
      room,
    ])) {
      const visit = ctx.db.stationVisit.characterId.find(characterId);
      if (visit)
        bodies.push({
          body: { id: characterId, shipId: stationId },
          location: { deckId: visitDeckId(visit) },
        });
    }
  for (const { body, visit } of outlook.apart())
    bodies.push({ body, location: { deckId: visitDeckId(visit) } });
  if (what === "fight" && !bodies.some(({ body }) => body.id === actor.id))
    bodies.push({ body: actor, location: { deckId: place.deckId } });
  return { actor, bodies, ashore: true };
}
export function crewRows(
  ctx: Pick<Context, "db">,
  bodies: NonNullable<ReturnType<typeof visibleBodiesToDraw>>["bodies"],
) {
  const out = [];
  for (const { body, location, standingElevationM } of bodies) {
    try {
      out.push(crewRow(ctx, { body, location, standingElevationM }));
    } catch {
      continue;
    }
  }
  return out;
}
