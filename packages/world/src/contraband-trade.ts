/**
 * Buying and selling at a hidden place (#718). As in the shops, the client sends
 * what it wants and the price it saw; price, place, credits and room in the bag
 * are decided here, in one transaction with the item and the wallet.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { isContraband } from "@sidereal/content/contraband";
import { CREDITS } from "@sidereal/content/currencies";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { contactAt, countTrade, leftToday, noteReach } from "./contraband";
import { transaction } from "./inventory";
import { requireNoCase } from "./law-case";
import { spendItemUnit } from "./medkit-use";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { deliver } from "./station-shops";
import { stationPlace } from "./station-visit";
import { changeMoney } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Mutation = { expectedRevision: bigint; operationId: string };
/** One text for every reason, so that asking around tells nobody anything. */
const NOTHING = "There is nothing here";

function fail(message: string): never {
  throw new SenderError(message);
}

function tradeAt(
  ctx: Context,
  actor: Parameters<typeof stationPlace>[1],
  definitionId: string,
  sells: boolean,
  expectedPrice: bigint,
) {
  const place = stationPlace(ctx, actor),
    contact = contactAt(ctx, place),
    offer = contact?.offers.find((o) => o.definitionId === definitionId);
  if (!place || !contact || !offer || contact.sells !== sells) fail(NOTHING);
  requireNoCase(ctx.db, actor.id, place.stationId);
  if (BigInt(offer.price) !== expectedPrice)
    fail("The price has changed. Look again");
  if (!leftToday(ctx, actor.id, contact, offer))
    fail(sells ? "No more today" : "Nobody wants more of it today");
  return { stationId: place.stationId, contact, offer };
}

export function buyContraband(
  ctx: Context,
  args: Mutation & { definitionId: string; expectedPrice: bigint },
) {
  const request = [args.definitionId, args.expectedPrice.toString()];
  transaction(ctx, args, "contraband-buy", request, (a) => {
    const operationId = `contraband-buy:${args.operationId}`,
      text = JSON.stringify(request),
      receipt = checkStationReceipt(ctx, a.actor.id, operationId, text);
    if (receipt.replay) return;
    const { stationId, contact, offer } = tradeAt(
      ctx,
      a.actor,
      args.definitionId,
      true,
      args.expectedPrice,
    );
    const price = BigInt(offer.price);
    const itemId = deliver(
      ctx,
      a,
      { definitionId: offer.definitionId, quality: "common" },
      1,
      `contraband:${receipt.id}`,
    );
    const wallet = changeMoney(ctx, a.actor, {
      currency: CREDITS,
      delta: -price,
      reason: "contraband-buy",
      operationId,
      ref: itemId,
    });
    countTrade(ctx, a.actor.id, contact, offer);
    noteReach(ctx, a.actor, contact);
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId,
      operationId,
      kind: "contraband-buy",
      request: text,
      targetId: itemId,
      creditsDelta: -price,
      resultingRevision: wallet.revision,
    });
  });
}
export function sellContraband(
  ctx: Context,
  args: Mutation & { itemId: string; expectedPrice: bigint },
) {
  const request = [args.itemId, args.expectedPrice.toString()];
  transaction(ctx, args, "contraband-sell", request, (a) => {
    const operationId = `contraband-sell:${args.operationId}`,
      text = JSON.stringify(request),
      receipt = checkStationReceipt(ctx, a.actor.id, operationId, text);
    if (receipt.replay) return;
    const item = a.data.items.find((i) => i.id === args.itemId);
    if (
      !item ||
      !isContraband(item.definitionId) ||
      !a.carriedContainer(item.containerId)
    )
      fail("You are not carrying that");
    const { stationId, contact, offer } = tradeAt(
      ctx,
      a.actor,
      item.definitionId,
      false,
      args.expectedPrice,
    );
    const price = BigInt(offer.price);
    spendItemUnit(
      ctx,
      item,
      { causationId: a.causationId ?? receipt.id, actorId: a.actor.id },
      "sold",
    );
    markShipFlightDirty(ctx, a.actor.shipId);
    const wallet = changeMoney(ctx, a.actor, {
      currency: CREDITS,
      delta: price,
      reason: "contraband-sell",
      operationId,
      ref: item.id,
    });
    countTrade(ctx, a.actor.id, contact, offer);
    noteReach(ctx, a.actor, contact);
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId,
      operationId,
      kind: "contraband-sell",
      request: text,
      targetId: item.id,
      creditsDelta: price,
      resultingRevision: wallet.revision,
    });
  });
}
