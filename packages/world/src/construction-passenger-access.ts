import { endShipAutopilot } from "./ship-autopilot-order";
import type { Identity } from "spacetimedb";
import type world from "./index";
import type { ReducerCtx, InferSchema, Infer } from "spacetimedb/server";
import type {
  constructionPassengerGrant,
  constructionPassengerVisit,
} from "./construction-passenger-tables";
import { passengerAdmission } from "@sidereal/sim/passenger-admission";
import type { PassengerAdmissionFacts } from "@sidereal/sim/passenger-admission";
import { shipMotionOf } from "./ship-motion";
import { hasGameReadAccess } from "./game-read-access";
type Find<T> = { find(id: string): T | undefined | null };
type Owned<T> = Omit<T, "ownerId"> & { owner: Identity };
type Fact<K extends keyof PassengerAdmissionFacts> = NonNullable<
  PassengerAdmissionFacts[K]
>;
export interface PassengerAccessDatabase {
  constructionPassengerGrant: {
    id: Find<Infer<typeof constructionPassengerGrant.rowType>>;
  };
  constructionPassengerVisit: {
    characterId: Find<Infer<typeof constructionPassengerVisit.rowType>>;
  };
  character: { id: Find<Owned<Fact<"actor">>> };
  constructionInstance: { id: Find<Owned<Fact<"instance">>> };
  ship: { id: Find<Owned<Fact<"ship">> & { name: string }> };
  constructionFlightBinding: { shipId: Find<Owned<Fact<"binding">>> };
  constructionLocation: { characterId: Find<Fact<"location">> };
  worldAdmission: { characterId: Find<Owned<Fact<"admission">>> };
  shipWorldMotion: { shipId: Find<Fact<"motion">> };
  constructionDeck: { id: Find<Fact<"deck">> };
  retiredIdentity: { source: { find(id: Identity): unknown } };
  authSession: {
    by_owner: {
      filter(id: Identity): Iterable<{ game: boolean; expiresMicros: bigint }>;
    };
  };
}
/** Kept separate from ownedGameShipAccess and hasAcceptedAuthoredFlight. Views
 * use schedule-materialized expiry; reducer/tick callers always supply now. */
export function acceptedPassengerAccess(
  ctx: { sender: Identity; db: PassengerAccessDatabase },
  characterId: string,
  nowMicros?: bigint,
) {
  const denied = () =>
    passengerAdmission({
      principalId: ctx.sender.toHexString(),
      liveGame: false,
    });
  const a = ctx.db.character.id.find(characterId),
    v = ctx.db.constructionPassengerVisit.characterId.find(characterId);
  if (!a || !v || !a.owner.isEqual(ctx.sender)) return denied();
  let liveGame = false;
  if (nowMicros === undefined) {
    liveGame = hasGameReadAccess(
      ctx.db as unknown as Parameters<typeof hasGameReadAccess>[0],
      ctx.sender,
    );
  } else if (!ctx.db.retiredIdentity.source.find(ctx.sender)) {
    let sessions = 0;
    for (const s of ctx.db.authSession.by_owner.filter(ctx.sender)) {
      if (++sessions > 64) return denied();
      if (s.game && s.expiresMicros > nowMicros) liveGame = true;
    }
  }
  const g = ctx.db.constructionPassengerGrant.id.find(v.grantId),
    i = ctx.db.constructionInstance.id.find(v.shipId),
    s = ctx.db.ship.id.find(v.shipId),
    b = ctx.db.constructionFlightBinding.shipId.find(v.shipId),
    m = ctx.db.worldAdmission.characterId.find(characterId);
  return passengerAdmission({
    principalId: ctx.sender.toHexString(),
    liveGame,
    nowMicros,
    // Named fields: copying the row would read the exact position (character-place.ts).
    actor: {
      id: a.id,
      ownerId: a.owner.toHexString(),
      shipId: a.shipId,
      connected: a.connected,
    },
    visit: { ...v, ownerId: v.owner.toHexString() },
    grant: g
      ? {
          ...g,
          ownerId: g.owner.toHexString(),
          granteeOwnerId: g.granteeOwner.toHexString(),
        }
      : undefined,
    instance: i
      ? {
          id: i.id,
          ownerId: i.owner.toHexString(),
          revision: i.revision,
          blueprintSha256: i.blueprintSha256,
        }
      : undefined,
    ship: s ? { ...s, ownerId: s.owner.toHexString() } : undefined,
    binding: b ? { ...b, ownerId: b.owner.toHexString() } : undefined,
    admission: m ? { ...m, ownerId: m.owner.toHexString() } : undefined,
    location:
      ctx.db.constructionLocation.characterId.find(characterId) ?? undefined,
    motion: shipMotionOf(ctx.db, v.shipId) ?? undefined,
    deck: ctx.db.constructionDeck.id.find(v.deckId) ?? undefined,
  });
}

/** A trip can span many deck visits. Only accepted, trip-limited passes
 * expire when boarding home or another ship. Pending offers remain intact. */
export function endOtherTrips(
  db: Pick<
    ReducerCtx<InferSchema<typeof world>>["db"],
    "constructionPassengerGrant"
  >,
  actor: { id: string; owner: Identity },
  keepGrantId?: string,
) {
  for (const g of [
    ...(db.constructionPassengerGrant?.by_grantee?.filter(actor.owner) ?? []),
  ])
    if (
      g.granteeId === actor.id &&
      g.oneVisit &&
      g.accepted &&
      g.id !== keepGrantId
    )
      db.constructionPassengerGrant.id.delete(g.id);
}

/** Stepping ashore or into space ends deck authority, but keeps the trip. */
export function finishPassengerVisit(
  db: Pick<
    ReducerCtx<InferSchema<typeof world>>["db"],
    | "constructionPassengerVisit"
    | "constructionPassengerGrant"
    | "shipAutopilot"
    | "shipTransit"
  >,
  visit: Infer<typeof constructionPassengerVisit.rowType>,
  continueTrip = false,
) {
  if (
    db.shipAutopilot?.shipId.find(visit.shipId)?.orderedBy === visit.characterId
  )
    endShipAutopilot(db, visit.shipId, "Pilot left");
  const grant = db.constructionPassengerGrant?.id.find(visit.grantId);
  if (!continueTrip && grant?.oneVisit && grant.granteeId === visit.characterId)
    db.constructionPassengerGrant.id.delete(grant.id);
  db.constructionPassengerVisit.characterId.delete(visit.characterId);
}
