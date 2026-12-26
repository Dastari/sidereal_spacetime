/**
 * Guests in a ship's own hangar (landing pads). The owner lets people in by name, at the lock; the pass
 * is good while the ship is down there. Who may go into several hangars under one pad says at the lock
 * which one it is.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import { SenderError } from "spacetimedb/server";
import { inOwnHangar } from "@sidereal/sim/station-pad";
import {
  HANGAR_LOCK_REACH_M,
  hangarLockGapM,
} from "@sidereal/sim/station-ways";
import { stationWaysOf, wingPlace } from "@sidereal/sim/station-ways-passages";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { isDead } from "./combat-damage";
import { berthClaimOf } from "./station-berths";
import { clearHangar, planOf } from "./station-docking";
import { guestKey, hangarsEntered, hangarsOf } from "./station-hangars";
import { stationPlaceOf } from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** People who may have a pass to one hangar at a time. */
export const HANGAR_GUESTS_MAX = 8;
const fail = (message: string): never => {
  throw new SenderError(message);
};

/** They stand in front of the lock under this pad, or in it; not in a hangar. */
function atLock(
  ctx: Context,
  characterId: string,
  stationId: string,
  padId: string,
) {
  const place = stationPlaceOf(ctx, characterId);
  if (!place || place.stationId !== stationId || place.hangarId) return false;
  const at = wingPlace(place.station, place, place.visit.linkId);
  return (
    !!at &&
    hangarLockGapM(stationWaysOf(place.station), padId, at) <=
      HANGAR_LOCK_REACH_M
  );
}
const guestsOf = ({ db }: ReadContext, shipId: string) =>
  [...(db.hangarGuest?.by_ship.filter(shipId) ?? [])].filter(
    ({ characterId }) => {
      const owner = db.character.id.find(characterId)?.owner;
      return owner && !db.ship.id.find(shipId)?.owner.isEqual(owner);
    },
  );

export function letIntoHangar(
  ctx: Context,
  args: { shipId: string; characterId: string; allowed: boolean },
) {
  const { db } = ctx,
    { shipId, characterId, allowed } = args,
    actor = activeCharacterFor(db, ctx.sender),
    claim = berthClaimOf(db, shipId);
  if (!actor?.connected) return fail("Character unavailable");
  if (!claim || !db.ship.id.find(shipId)?.owner.isEqual(ctx.sender))
    return fail("Only the owner of the ship lets people into its hangar");
  const id = guestKey(shipId, characterId),
    row = db.hangarGuest.id.find(id);
  if (!allowed) {
    if (row) db.hangarGuest.id.delete(id);
    const host = db.stationPlanHost.stationId.find(claim.stationId),
      plan = host && planOf(db, host);
    // Nobody shuts themselves out.
    if (
      plan &&
      row &&
      inOwnHangar(claim.kind, claim.phase) &&
      !db.character.id.find(characterId)?.owner.isEqual(ctx.sender)
    )
      clearHangar(ctx, plan, claim, characterId);
    return;
  }
  const guest = db.character.id.find(characterId);
  if (!inOwnHangar(claim.kind, claim.phase))
    return fail("Your ship is not in its hangar");
  if (
    !guest?.connected ||
    guest.owner.isEqual(ctx.sender) ||
    isDead(ctx, guest.id)
  )
    return fail("They are not here");
  if (!atLock(ctx, actor.id, claim.stationId, claim.berthId))
    return fail("Go to the lock of your hangar");
  if (!atLock(ctx, guest.id, claim.stationId, claim.berthId))
    return fail(`${guest.name} is not at the lock`);
  if (row) return;
  if (guestsOf(ctx, shipId).length >= HANGAR_GUESTS_MAX)
    return fail(`You can let in ${HANGAR_GUESTS_MAX} people`);
  db.hangarGuest.insert({ id, shipId, characterId, chosenMicros: 0n });
}

export function chooseHangar(ctx: Context, { shipId }: { shipId: string }) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    claim = berthClaimOf(db, shipId);
  if (!actor?.connected) return fail("Character unavailable");
  if (
    !claim ||
    !hangarsOf(ctx, actor.id, claim.stationId, claim.berthId).some(
      (open) => open.claim.shipId === shipId,
    )
  )
    return fail("That hangar is not open to you");
  if (!atLock(ctx, actor.id, claim.stationId, claim.berthId))
    return fail("Go to the lock of the hangar");
  const id = guestKey(shipId, actor.id),
    old = db.hangarGuest.id.find(id),
    chosenMicros = ctx.timestamp.microsSinceUnixEpoch;
  if (old) db.hangarGuest.id.update({ ...old, chosenMicros });
  else
    db.hangarGuest.insert({ id, shipId, characterId: actor.id, chosenMicros });
}

/** The hangars the viewer may go into on the station they walk on. */
export function ownHangars(ctx: ReadContext) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender),
    visit = actor && db.stationVisit?.characterId.find(actor.id);
  if (!actor || !visit) return [];
  const open = hangarsOf(ctx, actor.id, visit.stationId),
    enters = hangarsEntered(open);
  return open.map(({ claim, mine }) => {
    const { shipId, berthId } = claim,
      captain =
        db.gameShipAccess?.shipId.find(shipId)?.characterId ||
        claim.characterId;
    return {
      ...{ shipId, stationId: claim.stationId, berthId, mine },
      shipName: db.ship.id.find(shipId)?.name ?? "",
      ownerName: db.character.id.find(captain)?.name ?? "",
      enters: enters.get(berthId) === shipId,
      guests: mine
        ? guestsOf(ctx, shipId).map(({ characterId }) => ({
            characterId,
            name: db.character.id.find(characterId)?.name ?? "",
          }))
        : [],
      ...{ entryId: claim.entryId, phase: claim.phase },
      ...{ collarM: claim.collarM, shiftM: claim.shiftM },
      ...{ toX: claim.toX, toY: claim.toY, toHeading: claim.toHeading },
      ...{ moveSeconds: claim.moveSeconds, phaseMicros: claim.phaseMicros },
      revision: claim.revision,
    };
  });
}
