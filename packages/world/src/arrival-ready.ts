import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { ARRIVAL_RULES } from "@sidereal/sim/jump-travel";
import { activeCharacterIdFor } from "./active-character";
import { LAST_PAGE } from "./arrival-flight";
import { aboardArrival } from "./arrival-scenery";

type Context = ReducerCtx<InferSchema<typeof world>>;

/** A late reply (or a replay) changes nothing. The client names neither a
 * character nor a ship and cannot change a route, a pose or a deadline. */
export function arrivalReady(ctx: Context, startMicros: bigint) {
  const flight = aboardArrival(ctx);
  if (
    !flight ||
    flight.startMicros !== startMicros ||
    flight.page !== LAST_PAGE ||
    (flight.mode !== "gate" && flight.mode !== "drive")
  )
    return;
  const id = activeCharacterIdFor(ctx.db, ctx.sender);
  if (!id || flight.ready.includes(id)) return;
  ctx.db.shipArrival.shipId.update({ ...flight, ready: [...flight.ready, id] });
}

/** Decide just before the gate starts lighting (1.2 s). Extending the same
 * replicated clock keeps the two ends, wave and ship together. A missed tick
 * never rewinds the light. Obstruction delays remain independent. */
export function arrivalDuration(
  ctx: Context,
  shipId: string,
  start: bigint,
  length: bigint,
  convoy?: () => readonly string[],
) {
  const remaining = start + length - ctx.timestamp.microsSinceUnixEpoch;
  if (remaining > 1_500_000n || remaining <= 1_200_000n) return length;
  const { db } = ctx,
    own = db.shipArrival?.shipId.find(shipId);
  if (!own || own.startMicros !== start) return length;
  const limit =
    own.plannedMicros + BigInt(Math.round(ARRIVAL_RULES.grace * 1e6));
  if (length >= limit) return length;
  function waiting(id: string) {
    const marker = db.shipArrival.shipId.find(id);
    if (!marker || marker.startMicros !== start || marker.mode !== own!.mode)
      return false;
    for (const actor of db.character.by_ship.filter(id)) {
      if (!actor.connected || marker.ready.includes(actor.id)) continue;
      if (
        db.worldAdmission.characterId.find(actor.id)?.shipId === id &&
        !db.stationVisit.characterId.find(actor.id) &&
        !db.evaBody.characterId.find(actor.id) &&
        activeCharacterIdFor(db, actor.owner) === actor.id
      )
        return true;
    }
    return false;
  }
  if (
    !waiting(shipId) &&
    !convoy?.().some((id) => id !== shipId && waiting(id))
  )
    return length;
  const next = length + 500_000n;
  return next < limit ? next : limit;
}
