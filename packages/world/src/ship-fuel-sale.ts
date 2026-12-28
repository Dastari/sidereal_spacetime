/**
 * Fuel for credits at a station or depot (#1439). The first tenth of a tank is free and flows by itself
 * (`applyPropulsionLoad`); the rest is bought here by the litre, as much as the buyer wants.
 */
import {
  SenderError,
  t,
  type Infer,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { fuelPrice, SHIP_FUEL_ID } from "@sidereal/content/ship-fuel";
import { SHOP_TERMS } from "@sidereal/content/shop-economy";
import { shelfNow, tradedShelves } from "@sidereal/sim/station-economy";
import type world from "./index";
import { activeCharacterFor, activeCharacterIdFor } from "./active-character";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { MIN_FUEL_L, tankWorks } from "./ship-propellant";
import { archiveJson } from "./ship-operator";
import { saveFuel, tanksOf } from "./ship-running";
import { serviceStation } from "./ship-service-station";
import { shownTanks, syncFuel } from "./shown-figures";
import { berthClaimOf } from "./station-berths";
import {
  moveStock,
  shelfRow,
  stockedShelves,
  tradingPlanOf,
} from "./station-economy";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { changeMoney } from "./wallet";

function fail(message: string): never {
  throw new SenderError(message);
}

type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;
/** The station at whose berth, or in whose hangar, this ship of the character lies. */
function dockedAt(
  { db }: Pick<ReadContext, "db">,
  actor: { readonly id: string },
  shipId: string,
): string | undefined {
  const claim = berthClaimOf(db, shipId),
    access = db.gameShipAccess.shipId.find(shipId);
  return claim?.phase === "docked" &&
    access?.characterId === actor.id &&
    access.lifecycle === "active"
    ? claim.stationId
    : undefined;
}
export const ownDockedShipProjection = t.row("OwnDockedShipProjection", {
  shipId: t.string().primaryKey(),
  stationId: t.string(),
  /** Empty while the ship is down in its own hangar. */
  berthId: t.string(),
  /** Of the tanks that work. */
  remainingL: t.f64(),
  capacityL: t.f64(),
  /** What the pump of the station still has. */
  pumpL: t.f64(),
});
/** On foot on a station: the own ships that lie there, for its service desk (#2588). Nobody else
 * learns of them. */
export function ownDockedShips(
  ctx: ReadContext,
): Infer<typeof ownDockedShipProjection>[] {
  const { db } = ctx,
    // Not their own row: that changes with every step.
    id = activeCharacterIdFor(db, ctx.sender),
    visit = id && db.stationVisit.characterId.find(id),
    host = visit && db.stationPlanHost.stationId.find(visit.stationId);
  if (!host) return [];
  const pump = tradedShelves(host.planId).find(
      ({ offer }) => offer.definitionId === SHIP_FUEL_ID,
    ),
    pumpL = pump
      ? shelfNow(
          shelfRow(ctx, host.stationId, pump.shop.id, pump.offer),
          pump,
          // Only basics fill up with time, and fuel is none.
          0n,
          SHOP_TERMS,
        ).quantity
      : 0;
  return [...db.gameShipAccess.by_owner.filter(ctx.sender)].flatMap(
    ({ shipId }) => {
      if (dockedAt(ctx, { id }, shipId) !== host.stationId) return [];
      const tanks = shownTanks(db, shipId).filter(
          ({ mountId }) =>
            db.shipComponentDamage.id.find(`${shipId}|${mountId}`)?.hp !== 0,
        ),
        sum = (of: "remainingL" | "capacityL") =>
          tanks.reduce((n, tank) => n + tank[of], 0);
      return {
        ...{ shipId, stationId: host.stationId, pumpL },
        berthId: berthClaimOf(db, shipId)?.berthId ?? "",
        remainingL: sum("remainingL"),
        capacityL: sum("capacityL"),
      };
    },
  );
}

export function buyShipFuel(
  ctx: ReducerCtx<InferSchema<typeof world>>,
  args: {
    shipId: string;
    stationId: string;
    litres: number;
    /** What the buyer saw. They never pay more. */
    mostCredits: number;
    operationId: string;
  },
) {
  const { shipId, stationId, litres, operationId } = args;
  const actor = activeCharacterFor(ctx.db, ctx.sender);
  if (
    !actor?.connected ||
    !ctx.db.ship.id.find(shipId)?.owner.isEqual(actor.owner) ||
    // Aboard, or on foot on the station where the ship lies at a berth.
    (actor.shipId !== shipId && dockedAt(ctx, actor, shipId) !== actor.shipId)
  )
    fail("Only the owner can buy fuel, aboard or at the station of the ship");
  const kind = "ship-fuel",
    request = archiveJson({ kind, ...args }),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  if (!Number.isFinite(litres) || litres <= 0) fail("Choose how much fuel");
  if (serviceStation(ctx.db, shipId)?.stationId !== stationId)
    fail("Stop at a station or depot to buy fuel");
  const tanks = tanksOf(ctx.db, shipId);
  // Every place has only what its supply ship brought. The free tenth does not come from here.
  const plan = tradingPlanOf(ctx, stationId),
    shelf =
      plan &&
      stockedShelves(ctx, stationId, plan).find(
        ({ offer }) => offer.definitionId === SHIP_FUEL_ID,
      );
  if (shelf && !shelf.quantity)
    fail("There is no fuel left here. The next supply ship brings more");
  const wanted = Math.min(litres, shelf ? shelf.quantity : Infinity);
  let left = wanted;
  const filled = tanks.map((tank) => {
    const more = tankWorks(ctx.db, tank)
      ? Math.max(0, Math.min(left, tank.capacityL - tank.remainingL))
      : 0;
    left -= more;
    return { ...tank, remainingL: tank.remainingL + more };
  });
  const bought = wanted - left;
  if (bought <= MIN_FUEL_L)
    fail(tanks.length ? "The fuel tank is full" : "No fuel tank aboard");
  const credits = fuelPrice(bought);
  if (credits > args.mostCredits) fail("The price has changed");
  if (shelf)
    moveStock(ctx, stationId, {
      ...{ kind, actorId: actor.id, ref: operationId, spent: BigInt(credits) },
      moves: [{ ...shelf, ware: shelf.offer, change: -Math.ceil(bought) }],
    });
  const paid = changeMoney(ctx, actor, {
    currency: CREDITS,
    delta: -BigInt(credits),
    reason: "ship-fuel",
    ref: shipId,
    operationId,
  });
  saveFuel(ctx.db, shipId, filled);
  syncFuel(ctx.db, shipId);
  markShipFlightDirty(ctx, shipId);
  writeStationReceipt(ctx, {
    id: receipt.id,
    actorId: actor.id,
    ...{ operationId, kind, request, stationId },
    targetId: shipId,
    creditsDelta: -BigInt(credits),
    resultingRevision: paid.revision,
  });
}
