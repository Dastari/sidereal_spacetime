/**
 * The way home that always works (#248): a ship in another star system is towed to the berths of the first
 * one, with everybody and everything aboard. It needs no helm, power or fuel, because it is meant for ships
 * that have none left. It takes long, and a hit ends it, so it is neither an escape nor a short cut.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import { HOME_SYSTEM } from "@sidereal/content/star-systems";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { shipPrefabBinding } from "./ship-logic";
import { zeroShipPilotInputs } from "./eva-docking";
import { isShipLockedInTransit } from "./gate-hold";
import { recordLifecycleEvent } from "./lifecycle";
import { shipMotionOf } from "./ship-motion";
import { freeBerth } from "./shared-world";
import {
  isShipActivelyDocked,
  relocateShip,
  shipHeldBack,
} from "./transit-gate";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = ViewCtx<InferSchema<typeof world>>;
export const TOW_MICROS = 180_000_000n;
/** Tried again after this time while the ship cannot go or no berth is free. */
const AGAIN_MICROS = 10_000_000n;

function heldBack(ctx: Context, shipId: string): string | undefined {
  const systemId = shipMotionOf(ctx.db, shipId)?.systemId;
  if (!systemId || systemId === HOME_SYSTEM)
    return "A tow comes only to ships in another star system";
  if (isShipLockedInTransit(ctx.db, shipId))
    return "A jump gate has the ship already";
  if (isShipActivelyDocked(ctx.db, shipId)) return "Undock first";
  return shipHeldBack(ctx, shipId, {
    systemId,
    destinationSystemId: HOME_SYSTEM,
  });
}

/** The owner, aboard, calls the tow or sends it away again. */
export function callShipTow(ctx: Context, { call }: { call: boolean }) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    ship = actor && ctx.db.ship.id.find(actor.shipId);
  if (!ship?.owner.isEqual(ctx.sender))
    throw new SenderError("Only the owner aboard can call a tow");
  if (!call) {
    ctx.db.shipTow.shipId.delete(ship.id);
    return;
  }
  if (ctx.db.shipTow.shipId.find(ship.id))
    throw new SenderError("The tow is on its way");
  const wrong = heldBack(ctx, ship.id);
  if (wrong) throw new SenderError(wrong);
  ctx.db.shipTow.insert({
    shipId: ship.id,
    endsMicros: ctx.timestamp.microsSinceUnixEpoch + TOW_MICROS,
  });
}

export function stepShipTows(ctx: Context) {
  const now = ctx.timestamp.microsSinceUnixEpoch;
  for (const row of [...ctx.db.shipTow.iter()]) {
    const { shipId } = row;
    if (now < row.endsMicros) continue;
    const from = shipMotionOf(ctx.db, shipId)?.systemId;
    if (!from || from === HOME_SYSTEM) {
      ctx.db.shipTow.shipId.delete(shipId);
      continue;
    }
    const berth = heldBack(ctx, shipId)
      ? undefined
      : freeBerth(
          ctx.db,
          HOME_SYSTEM,
          shipPrefabBinding(ctx.db, shipId)?.eva.radiusM,
        );
    if (!berth) {
      ctx.db.shipTow.shipId.update({ ...row, endsMicros: now + AGAIN_MICROS });
      continue;
    }
    ctx.db.shipTow.shipId.delete(shipId);
    zeroShipPilotInputs(ctx, shipId);
    relocateShip(ctx, shipId, HOME_SYSTEM, { ...berth, heading: 0 }, 0);
    recordLifecycleEvent(
      ctx,
      {
        objectId: shipId,
        objectKind: "ship",
        frameId: HOME_SYSTEM,
        adoptAs: "active",
      },
      "object.updated",
      { causationId: `tow:${shipId}:${now}` },
      { event: "ship.towed", originSystemId: from },
    );
  }
}

export function ownShipTows(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor && ctx.db.shipTow.shipId.find(actor.shipId);
  return row ? [row] : [];
}
