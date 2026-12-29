import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  SHIP_RIGHT,
  validShipRights,
  type ShipRight,
} from "@sidereal/sim/passenger-admission";
import { acceptedPassengerAccess } from "./construction-passenger-access";

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Historical inventory passes also work without boarding. A timed passenger
 * with one of these passes keeps the old machine access (#337). */
function inventoryPass(
  ctx: ReadContext,
  shipId: string,
  id: string,
  now?: bigint,
) {
  if (!ctx.db.shipInventoryGrant?.by_grantee) return false;
  let count = 0;
  for (const grant of ctx.db.shipInventoryGrant.by_grantee.filter(ctx.sender)) {
    if (++count > 128) break;
    if (
      grant.shipId === shipId &&
      grant.granteeOwner.isEqual(ctx.sender) &&
      grant.granteeId === id &&
      grant.capability === "inventory.transfer" &&
      !grant.revoked &&
      (!now || grant.expiresMicros > now)
    )
      return true;
  }
  return false;
}

/** Permission only. The caller still proves reach, station, power and input
 * lease. World steps supply the actor's principal and their current time. */
export function mayAboard(
  ctx: ReadContext,
  id: string,
  shipId: string,
  right: ShipRight | "repair",
  now?: bigint,
): boolean {
  const ship = ctx.db.ship?.id.find(shipId);
  if (!ship) return false;
  if (ship.owner.isEqual(ctx.sender)) return true;
  // A shop is on shore. Only a standing invitation accepted by boarding
  // allows a later sale, and the shop checks this ship is docked there.
  if (right === "sell") {
    for (const g of ctx.db.constructionPassengerGrant?.by_ship.filter(shipId) ??
      []) {
      if (
        g.granteeId === id &&
        g.granteeOwner.isEqual(ctx.sender) &&
        g.owner.isEqual(ship.owner) &&
        g.accepted &&
        validShipRights(g.rights) &&
        g.rights & SHIP_RIGHT.sell &&
        (!now || g.expiresMicros > now) &&
        g.instanceRevision ===
          ctx.db.constructionInstance.id.find(shipId)?.revision
      )
        return true;
    }
    return false;
  }
  if (right === "cargo" && inventoryPass(ctx, shipId, id, now)) return true;
  const visit = ctx.db.constructionPassengerVisit?.characterId.find(id);
  if (!visit?.grantId || visit.shipId !== shipId) return false;
  const grant = ctx.db.constructionPassengerGrant.id.find(visit.grantId);
  if (
    !grant ||
    !acceptedPassengerAccess(ctx, id, now || undefined).readInterior
  )
    return false;
  if (!grant.rights)
    return (
      right === "repair" ||
      right === "board" ||
      (right === "machines" && inventoryPass(ctx, shipId, id, now))
    );
  return (
    validShipRights(grant.rights) &&
    !!(grant.rights & SHIP_RIGHT[right === "repair" ? "machines" : right])
  );
}

export const isShipCrew = (
  ctx: ReadContext,
  actor: { id: string; shipId: string },
  shipId: string,
  nowMicros?: bigint,
) =>
  actor.shipId === shipId &&
  ctx.db.constructionPassengerVisit?.characterId.find(actor.id)?.shipId ===
    shipId &&
  mayAboard(ctx, actor.id, shipId, "machines", nowMicros);

/** Extra check for a helm command that already proves native owner admission
 * or passenger pilot admission. The latter does not imply gun or mining use. */
export function helmRight(
  ctx: ReadContext,
  id: string,
  shipId: string,
  right: ShipRight,
  now?: bigint,
) {
  return (
    !ctx.db.constructionPassengerVisit?.characterId.find(id) ||
    mayAboard(ctx, id, shipId, right, now)
  );
}

/** A second operator uses an occupied seat on this deck as a console. A seat
 * pending recovery is unusable. Station furniture has no such binding. */
export function atShipConsole(
  ctx: ReadContext,
  id: string,
  shipId: string,
  right: ShipRight,
  now?: bigint,
) {
  const seat = ctx.db.couchSeat?.characterId.find(id);
  const binding =
    seat && ctx.db.constructionInteractionBinding?.objectId.find(seat.objectId);
  if (
    !binding ||
    binding.recoveryRequested ||
    binding.instanceId !== shipId ||
    right === "fly"
  )
    return false;
  const loc = ctx.db.constructionLocation.characterId.find(id);
  return (
    loc?.instanceId === shipId &&
    loc.deckId === binding.deckId &&
    mayAboard(ctx, id, shipId, right, now)
  );
}
