/**
 * Sitting down on the furniture of a station. Who sits where is a row of the
 * same private `couch_seat` table that ship seats use, so everything that asks
 * "is this person seated" already knows. The seats themselves come from the plan
 * (@sidereal/sim/station-seats) and have no rows. Standing up always works.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import type world from "./index";
import {
  canTakeStationSeat,
  stationSeat,
  stationSeatExits,
} from "@sidereal/sim/station-seats";
import { stationDeckId } from "@sidereal/sim/station-structure";
import { activeCharacterFor } from "./active-character";
import { saveCharacter } from "./character-place";
import { clearAim } from "./combat";
import { consumeInputControl } from "./input-control";
import {
  stationPeople,
  stationPlace,
  stationStructureOf,
} from "./station-visit";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

const MARK = "/seat/";
/** Object id of a station seat, for `interact` and `couch_seat`. */
export const stationSeatObject = (stationId: string, seatId: string) =>
  stationId + MARK + seatId;
function readSeatObject(objectId: string) {
  const at = objectId.indexOf(MARK);
  return at < 0
    ? undefined
    : { stationId: objectId.slice(0, at), seatId: objectId.slice(at + 6) };
}
/** Room between two bodies on the floor. */
const APART_M = 0.6;

function settle(
  ctx: Context,
  actor: NonNullable<ReturnType<Context["db"]["character"]["id"]["find"]>>,
  at: { x: number; y: number },
) {
  saveCharacter(ctx, {
    ...actor,
    localX: at.x,
    localY: at.y,
    sprinting: false,
  });
  const input = ctx.db.input.characterId.find(actor.id);
  if (input)
    ctx.db.input.characterId.update({
      ...input,
      dx: 0,
      dy: 0,
      throttle: 0,
      turn: 0,
      sprint: false,
    });
  clearAim(ctx, actor.id);
}

/** False when the object is not a station seat. */
export function interactWithStationSeat(
  ctx: Context,
  args: { objectId: string; action: string },
): boolean {
  const named = readSeatObject(args.objectId);
  if (!named) return false;
  const { db } = ctx,
    actor = activeCharacterFor(db, ctx.sender);
  if (!actor?.connected) throw new SenderError("Character unavailable");
  const own = db.couchSeat.characterId.find(actor.id);
  if (args.action === "stand") {
    // Sent twice, or after something else got them up: nothing to do.
    if (own?.objectId === args.objectId) leaveStationSeat(ctx, actor.id);
    return true;
  }
  if (args.action !== "sit")
    throw new SenderError("Action unavailable for this object");
  if (own?.objectId === args.objectId) return true;
  const place = stationPlace(ctx, actor),
    seat = place && stationSeat(place.station, named.seatId);
  if (!place || place.stationId !== named.stationId || !seat)
    throw new SenderError("Object unavailable");
  if (own) throw new SenderError("Stand up first");
  if (place.visit.linkId)
    throw new SenderError("Finish traversal before interacting");
  if (!consumeInputControl(ctx, actor.id))
    throw new SenderError("Current actor input control required");
  // A body that lies there needs the cushions of those who sit, and the other way round.
  if (
    [seat.id, ...seat.shares].some((id) =>
      db.couchSeat.objectId.find(stationSeatObject(named.stationId, id)),
    )
  )
    throw new SenderError("Seat occupied");
  if (!canTakeStationSeat(place.station, seat, place))
    throw new SenderError("Move closer to the object");
  db.couchSeat.insert({ characterId: actor.id, objectId: args.objectId });
  settle(ctx, actor, seat);
  return true;
}

/**
 * Up from a station seat onto the nearest free floor. With people on all of it
 * they stand where they sat and can walk off: a body inside furniture always
 * can. False when the character does not sit on a station.
 */
export function leaveStationSeat(ctx: Context, characterId: string): boolean {
  const { db } = ctx,
    row = db.couchSeat.characterId.find(characterId),
    named = row && readSeatObject(row.objectId);
  if (!named) return false;
  db.couchSeat.characterId.delete(characterId);
  const actor = db.character.id.find(characterId);
  // Moved away by something else: the place on this station is not theirs any more.
  if (!actor || actor.shipId !== named.stationId) return true;
  const station = stationStructureOf(ctx, named.stationId),
    seat = station && stationSeat(station, named.seatId);
  const others = seat
    ? [...stationPeople(ctx, named.stationId)].filter(
        (other) => other.body.id !== characterId && other.deck === seat.deck,
      )
    : [];
  const spot =
    seat &&
    stationSeatExits(station, seat).find((at) =>
      others.every(({ x, y }) => Math.hypot(x - at.x, y - at.y) >= APART_M),
    );
  settle(ctx, actor, spot ?? { x: actor.localX, y: actor.localY });
  return true;
}

/** The caller's own station seat as a row of `own_construction_seat`. */
export function ownStationSeat(ctx: ReadContext) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    row = actor && ctx.db.couchSeat.characterId.find(actor.id),
    named = row && readSeatObject(row.objectId),
    visit = named && ctx.db.stationVisit?.characterId.find(actor!.id);
  if (!actor?.connected || !visit || visit.stationId !== named.stationId)
    return [];
  return [
    {
      characterId: actor.id,
      instanceId: visit.stationId,
      deckId: stationDeckId(visit.stationId, visit.deck),
      objectId: row!.objectId,
      localX: actor.localX,
      localY: actor.localY,
      standingElevationM: visit.z,
      releasePending: false,
    },
  ];
}
