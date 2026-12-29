/**
 * How a person answers the Common Watch (#718): goods handed over, and a fine or
 * a wait. All of it in one transaction with the bag and the wallet.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import type world from "./index";
import { LAW } from "@sidereal/content/contraband";
import { CREDITS } from "@sidereal/content/currencies";
import { LAW_REFUSALS, lawAnswer } from "@sidereal/sim/contraband";
import { activeCharacterFor } from "./active-character";
import { markShipFlightDirty } from "./construction-flight-dirty";
import { transaction } from "./inventory";
import { lawRoomsOf, letOut, roomOf } from "./law";
import { caseGoods, caseAt } from "./law-case";
import { afterInspection } from "./crew-carry";
import { spendItemUnit } from "./medkit-use";
import { checkStationReceipt, writeStationReceipt } from "./station-hosting";
import { placeInStationRoom, requireFree } from "./station-plan-host";
import { leaveStationSeat } from "./station-seats";
import { stationPlace } from "./station-visit";
import { changeMoney, moneyOf } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;

function fail(message: string): never {
  throw new SenderError(message);
}

function openCaseOf(ctx: Context, characterId: string, stationId: string) {
  const row = caseAt(ctx.db, characterId, stationId);
  if (!row) fail(`The ${LAW.name} wants nothing from you`);
  return row;
}
/** Give up without a fight: hand the goods over, and pay or wait if the record
 * asks for it. Only contraband is taken. */
export function answerLaw(
  ctx: Context,
  args: { choice: string; expectedRevision: bigint; operationId: string },
) {
  transaction(ctx, args, "law-answer", [args.choice], (a) => {
    const operationId = `law:${args.operationId}`,
      request = JSON.stringify([args.choice]),
      receipt = checkStationReceipt(ctx, a.actor.id, operationId, request);
    if (receipt.replay) return;
    const place = stationPlace(ctx, a.actor),
      rooms = place && lawRoomsOf(place.station);
    if (!place || !rooms) fail("Nobody is here to answer to");
    const { stationId } = place,
      row = openCaseOf(ctx, a.actor.id, stationId);
    if (row.stage !== "open") fail("You are waiting already");
    if (!place.room || !rooms.answer.includes(place.room))
      fail("Go to Security or Arrivals first");
    const refusal = lawAnswer(
      row,
      args.choice,
      moneyOf(ctx.db, a.actor.id, CREDITS).balance,
    );
    if (refusal) fail(LAW_REFUSALS[refusal]);
    if (args.choice === "wait") {
      leaveStationSeat(ctx, a.actor.id);
      requireFree(ctx, a.actor);
    }

    const goods = caseGoods(ctx.db, a.actor.id, row),
      cause = {
        causationId: a.causationId ?? receipt.id,
        actorId: a.actor.id,
      };
    for (const g of goods)
      for (let n = g.quantity; n > 0; n--)
        spendItemUnit(
          ctx,
          ctx.db.inventoryItem.id.find(g.id)!,
          cause,
          "confiscated",
        );
    if (goods.length) {
      afterInspection(ctx, a.actor.id, goods);
      markShipFlightDirty(ctx, a.actor.shipId);
    }

    const fine = args.choice === "pay" ? BigInt(row.fine) : 0n;
    const wallet = fine
      ? changeMoney(ctx, a.actor, {
          currency: CREDITS,
          delta: -fine,
          reason: "law-fine",
          operationId,
          ref: stationId,
        })
      : undefined;
    if (args.choice === "wait") {
      if (
        !placeInStationRoom(ctx, a.actor.id, stationId, rooms.wait) ||
        roomOf(ctx, a.actor.id, stationId) !== rooms.wait
      )
        fail("The interview room is full. Try again soon");
      ctx.db.lawCase.characterId.update({
        ...row,
        stage: "waiting",
        countedMicros: ctx.timestamp.microsSinceUnixEpoch,
      });
    } else ctx.db.lawCase.characterId.delete(a.actor.id);
    writeStationReceipt(ctx, {
      id: receipt.id,
      actorId: a.actor.id,
      stationId,
      operationId,
      kind: fine ? "law-fine" : `law-${args.choice}`,
      request,
      targetId: goods.map((g) => g.id).join(","),
      creditsDelta: -fine,
      resultingRevision: wallet?.revision ?? 0n,
    });
  });
}
/** Stop waiting. The case is open again; the time waited so far still counts. */
export function leaveInterview(ctx: Context) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlace(ctx, actor),
    rooms = place && lawRoomsOf(place.station);
  if (!actor?.connected || !place || !rooms) fail("You are not waiting");
  const row = openCaseOf(ctx, actor.id, place.stationId);
  if (row.stage !== "waiting") fail("You are not waiting");
  leaveStationSeat(ctx, actor.id);
  requireFree(ctx, actor);
  if (!letOut(ctx, actor.id, place.stationId, rooms))
    fail("No free floor outside. Try again soon");
  ctx.db.lawCase.characterId.update({ ...row, stage: "open" });
}
