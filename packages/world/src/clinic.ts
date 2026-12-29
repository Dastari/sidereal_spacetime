/** Treatment at the port. An ordinary seat request never starts a bill. */
import { ScheduleAt } from "spacetimedb";
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
} from "spacetimedb/server";
import { CREDITS } from "@sidereal/content/currencies";
import { clinic } from "@sidereal/content/seating";
import { healCharacter, settledVitals } from "@sidereal/sim/combat-damage";
import {
  isClinicBed,
  stationSeat,
  treatmentPrice,
} from "@sidereal/sim/station-seats";
import type world from "./index";
import { activeCharacterFor } from "./active-character";
import { vitalsOf } from "./character-death";
import { readSeatObject } from "./seat-reach";
import { interactWithStationSeat } from "./station-seats";
import { stationPlaceOf } from "./station-visit";
import { changeMoney, moneyOf } from "./wallet";

type Context = ReducerCtx<InferSchema<typeof world>>;
type Timer = NonNullable<
  ReturnType<Context["db"]["clinicTimer"]["characterId"]["find"]>
>;

function bedHere(ctx: Context, characterId: string, objectId: string) {
  const at = stationPlaceOf(ctx, characterId),
    named = readSeatObject(objectId);
  if (
    !at ||
    !named ||
    named.stationId !== at.stationId ||
    at.hangarId ||
    at.visit.linkId
  )
    return;
  const seat = stationSeat(at.station, named.seatId);
  return seat && at.deck === seat.deck && isClinicBed(at.station.plan.id, seat)
    ? seat
    : undefined;
}

export function requestTreatment(
  ctx: Context,
  { objectId, expectedPrice }: { objectId: string; expectedPrice: number },
) {
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected || !bedHere(ctx, actor.id, objectId))
    throw new SenderError("Go to the clinic bed first");
  if (db.couchSeat.characterId.find(actor.id))
    throw new SenderError("Stand up first");
  const row = db.characterVitals.characterId.find(actor.id);
  if (!row || row.state !== "active" || row.health >= row.maxHealth)
    throw new SenderError("No treatment needed");
  const price = treatmentPrice(moneyOf(db, actor.id, CREDITS).balance);
  if (expectedPrice !== price)
    throw new SenderError("Check the treatment price again");
  // Same control, occupancy and reach checks as resting, in the same transaction.
  interactWithStationSeat(ctx, { objectId, action: "sit" });
  db.clinicTimer.insert({
    scheduledId: 0n,
    scheduledAt: ScheduleAt.time(
      ctx.timestamp.microsSinceUnixEpoch + BigInt(clinic.seconds) * 1_000_000n,
    ),
    characterId: actor.id,
    objectId,
    price,
  });
}

/** The first and only heal and the debit commit together. No reservation of money. */
export function treatPatient(ctx: Context, { timer }: { timer: Timer }) {
  if (!ctx.sender.isEqual(ctx.databaseIdentity))
    throw new SenderError("Server schedule only");
  const { db } = ctx,
    { characterId, objectId, price } = timer;
  const actor = db.character.id.find(characterId);
  if (
    !actor?.connected ||
    db.couchSeat.characterId.find(characterId)?.objectId !== objectId
  )
    return;
  const bed = bedHere(ctx, characterId, objectId);
  if (!bed || actor.localX !== bed.x || actor.localY !== bed.y) return;
  const row = db.characterVitals.characterId.find(characterId);
  if (!row || row.state !== "active") return;
  const now = ctx.timestamp.microsSinceUnixEpoch,
    vitals = settledVitals(vitalsOf(row), now);
  if (vitals.health >= vitals.maxHealth) return;
  const healed = healCharacter(vitals, vitals.maxHealth, now);
  if (price > 0) {
    if (moneyOf(db, characterId, CREDITS).balance < BigInt(price)) return;
    changeMoney(ctx, actor, {
      currency: CREDITS,
      delta: -BigInt(price),
      reason: "clinic",
      ref: objectId,
      operationId: "clinic-" + timer.scheduledId,
    });
  }
  db.characterVitals.characterId.update({ ...row, ...healed.vitals });
}
