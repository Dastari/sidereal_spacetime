/**
 * Fuel for credits at a station or depot (#1439). The first tenth of a tank is free and flows by itself
 * (`applyPropulsionLoad`); the rest is bought here by the litre, as much as the buyer wants.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { fuelPrice } from "@sidereal/content/ship-fuel";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { MIN_FUEL_L, tankWorks } from "./ship-propellant";
import { archiveJson } from "./ship-operator";
import { saveFuel, tanksOf } from "./ship-running";
import { serviceStation } from "./ship-service-station";
import { syncFuel } from "./shown-figures";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { changeMoney } from "./wallet";

function fail(message: string): never {
  throw new SenderError(message);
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
    actor.shipId !== shipId ||
    !ctx.db.ship.id.find(shipId)?.owner.isEqual(actor.owner)
  )
    fail("Only the owner aboard can buy fuel for a ship");
  const kind = "ship-fuel",
    request = archiveJson({ kind, ...args }),
    receipt = checkStationReceipt(ctx, actor.id, operationId, request);
  if (receipt.replay) return;
  if (!Number.isFinite(litres) || litres <= 0) fail("Choose how much fuel");
  if (serviceStation(ctx.db, shipId)?.stationId !== stationId)
    fail("Stop at a station or depot to buy fuel");
  const tanks = tanksOf(ctx.db, shipId);
  let left = litres;
  const filled = tanks.map((tank) => {
    const more = tankWorks(ctx.db, tank)
      ? Math.max(0, Math.min(left, tank.capacityL - tank.remainingL))
      : 0;
    left -= more;
    return { ...tank, remainingL: tank.remainingL + more };
  });
  const bought = litres - left;
  if (bought <= MIN_FUEL_L)
    fail(tanks.length ? "The fuel tank is full" : "No fuel tank aboard");
  const credits = fuelPrice(bought);
  if (credits > args.mostCredits) fail("The price has changed");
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
