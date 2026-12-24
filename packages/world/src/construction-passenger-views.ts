import { t, type InferSchema, type ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  isStationActorRole,
  isStationAdmissionSource,
} from "@sidereal/sim/station-hosting";
import { hasGameReadAccess } from "./game-read-access";
import { activeCharacterFor } from "./active-character";
import { supportedBody } from "./character-place";
import { acceptedPassengerAccess } from "./construction-passenger-access";
import { ownedGameShipAccess } from "./game-ship-access-authority";
import { createConstructionStandingSupport } from "./construction-standing-support";
import {
  isBodyVisible,
  resolveInteriorVisibility,
} from "./interior-visibility";
import { personOf, stationPeopleSeenFromSpace } from "./station-outside";
import { stationPeople, stationPlace, stationSight } from "./station-visit";
import { currentNavigationOperatorSnapshots } from "./navigation-operator-presentation";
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
});
/** Owner sees their invitations; recipient sees only invitations naming their
 * current character. No account identity, documents or control grants leak. */
export function ownPassengerGrants(ctx: Context) {
  const a = currentActor(ctx);
  if (!a) return [];
  const out = new Map<
    string,
    {
      id: string;
      shipId: string;
      granteeId: string;
      deckId: string;
      instanceRevision: bigint;
      expiresMicros: bigint;
      revision: bigint;
      issuedByYou: boolean;
    }
  >();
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
      out.set(g.id, {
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
  operatorPoseState: t.string(),
  operatorSnapshot: t.option(t.string()),
});
const support = createConstructionStandingSupport();
/**
 * The bodies the current actor may see: characters standing on the actor's own current deck of the
 * ship or hosted station the actor is aboard, when the actor holds owned, accepted-passenger, or
 * admitted-station-visitor interior access there.
 * Stair/traversal bodies are excluded (their projections own moving vertical poses). Returns
 * undefined when the viewer has no valid interior scope. Membership comes from accepted
 * locations, so other decks' moving character rows do not invalidate this deck's crew.
 * Shared by every crew projection so they can never disagree about who is visible.
 */
export function visibleInteriorBodies(ctx: Context) {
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
  // The owner sees the whole deck. No position is read for them here, so the crew views that show
  // no position do not run again at every step somebody walks (character-place.ts).
  const visibility = instance.owner.isEqual(ctx.sender)
    ? undefined
    : resolveInteriorVisibility(ctx, a, instance, deck);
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
    // Stair/traversal projections own moving vertical poses; do not expose stale
    // standing coordinates as an alternate accepted transform.
    if (
      ctx.db.constructionStairWalk.characterId.find(body.id) ||
      ctx.db.constructionTraversal.characterId.find(body.id)
    )
      continue;
    try {
      const standingElevationM = support({
        actor: supportedBody(body),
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
  // Positions are read only once somebody else is on the station.
  let sight: ReturnType<typeof stationSight> | undefined;
  for (const person of stationPeople(ctx, place.stationId))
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
export function visibleBodiesToDraw(ctx: Context) {
  const inside = visibleInteriorBodies(ctx),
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
  const visible = visibleBodiesToDraw(ctx);
  if (!visible) return [];
  // EMPTY activation returns before any new source admission or pinned visual resolver.
  let operatorSnapshot: (
    entry: NonNullable<typeof visible>["bodies"][number],
  ) => string | undefined;
  try {
    const { instance, deck } = visible;
    operatorSnapshot =
      instance && deck
        ? currentNavigationOperatorSnapshots(ctx, {
            ...visible,
            instance,
            deck,
          })
        : () => undefined;
  } catch {
    operatorSnapshot = () => undefined;
  }
  const out = [];
  for (const { body, location, standingElevationM } of visible.bodies) {
    try {
      const vitals = ctx.db.characterVitals.characterId.find(body.id);
      const dead = vitals?.state === "dead" || vitals?.state === "downed";
      const pilot = ctx.db.constructionPilotSeat.characterId.find(body.id);
      const seated =
        !!pilot ||
        !!ctx.db.couchSeat.characterId.find(body.id) ||
        ctx.db.station.shipId.find(body.shipId)?.occupantId === body.id;
      const operatorPoseState = seated
        ? pilot?.recoveryRequested || dead || !body.connected
          ? "recovering"
          : "occupied"
        : "none";
      let snapshot: string | undefined;
      try {
        snapshot = operatorSnapshot({ body, location, standingElevationM });
      } catch {
        // A presentation helper failure never withdraws an already filtered body.
        snapshot = undefined;
      }
      out.push({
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
        dead,
        operatorPoseState,
        operatorSnapshot: snapshot,
      });
    } catch {
      continue;
    }
  }
  return out;
}
