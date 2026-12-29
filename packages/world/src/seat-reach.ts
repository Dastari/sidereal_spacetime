import { deckGeometryCache } from "./deck-geometry-cache";
/**
 * What somebody reaches from a seat, a bed or the helm (#864). The rule itself is
 * the one of the action list on the screen (@sidereal/sim/object-actions), so that
 * the list and the server cannot say different things.
 */
import type { InferSchema, ViewCtx } from "spacetimedb/server";
import type world from "./index";
import {
  type ActionVerb,
  type BodyPose,
  poseReachM,
} from "@sidereal/sim/object-actions";
import {
  prefabSeatsOfDocument,
  shipSeatPose,
  type PrefabSeatDefinition,
} from "@sidereal/sim/prefab-seats";
import { stationSeat, stationSeatExits } from "@sidereal/sim/station-seats";
import { remembers } from "./ship-place";
import { furnishingState } from "./ship-furnishings-tables";
import {
  stationStructureOf,
  type StationPlace,
  type StationReadContext,
} from "./station-visit";

type Db = ViewCtx<InferSchema<typeof world>>["db"];
/** Tables may be missing in the small databases of older tests. */
type Context = {
  db: StationReadContext["db"] &
    Partial<
      Pick<
        Db,
        | "constructionPilotSeat"
        | "couchSeat"
        | "constructionInteractionBinding"
        | "shipFurnishingState"
      >
    >;
};

const MARK = "/seat/";
/** Object id of a station seat, for `interact` and `couch_seat`. */
export const stationSeatObject = (stationId: string, seatId: string) =>
  stationId + MARK + seatId;
export function readSeatObject(objectId: string) {
  const at = objectId.indexOf(MARK);
  return at < 0
    ? undefined
    : {
        stationId: objectId.slice(0, at),
        seatId: objectId.slice(at + MARK.length),
      };
}

// Only reuse geometry for identical serialized inputs. Permissions, reach,
// supported approaches and occupancy remain live on every view read.
const shipSeats = deckGeometryCache<{
  document: string;
  revision?: bigint;
  blueprintId?: string;
  blueprintSha256?: string;
  furnishings: string;
  seats: PrefabSeatDefinition[];
}>((row) => row.document.length + row.furnishings.length);
/** Every place to sit or lie on a prefab ship. */
export function shipSeatsOf(
  ctx: { db: Parameters<typeof furnishingState>[0] },
  instance: {
    id: string;
    documentJson: string;
    revision?: bigint;
    blueprintId?: string;
    blueprintSha256?: string;
  },
) {
  const state = furnishingState(ctx.db, instance.id);
  const prior = shipSeats.get(instance.id);
  if (
    prior &&
    prior.furnishings === state.overridesJson &&
    ((remembers(ctx.db) &&
      instance.revision !== undefined &&
      !!instance.blueprintSha256 &&
      prior.revision === instance.revision &&
      prior.blueprintId === instance.blueprintId &&
      prior.blueprintSha256 === instance.blueprintSha256) ||
      prior.document === instance.documentJson)
  )
    return prior.seats;
  const document = instance.documentJson;
  const seats = prefabSeatsOfDocument(document, state.overrides);
  shipSeats.set(instance.id, {
    document,
    revision: instance.revision,
    blueprintId: instance.blueprintId,
    blueprintSha256: instance.blueprintSha256,
    furnishings: state.overridesJson,
    seats,
  });
  return seats;
}

/** Standing includes crouching: both do the same things. */
export function bodyPose(
  ctx: Context,
  characterId: string,
): Extract<BodyPose, "standing" | "seated" | "lying" | "helm"> {
  const { db } = ctx;
  if (db.constructionPilotSeat?.characterId.find(characterId)) return "helm";
  const seat = db.couchSeat?.characterId.find(characterId);
  if (!seat) return "standing";
  const named = readSeatObject(seat.objectId);
  if (named) {
    const station = stationStructureOf(ctx, named.stationId);
    return station && stationSeat(station, named.seatId)?.spec.pose === "lie"
      ? "lying"
      : "seated";
  }
  const binding = db.constructionInteractionBinding?.objectId.find(
      seat.objectId,
    ),
    instance = binding && db.constructionInstance?.id.find(binding.instanceId),
    place =
      instance &&
      shipSeatsOf(ctx, instance).find(
        ({ placementId }) => placementId === binding!.sourceId,
      );
  return place && shipSeatPose(place) === "lie" ? "lying" : "seated";
}
/** How far this person can do it from now, or undefined when not from there. */
export const reachNow = (
  ctx: Context,
  characterId: string,
  verb: ActionVerb,
  reachM: number,
) => poseReachM(bodyPose(ctx, characterId), verb, reachM);
/** The nearest free floor beside the station seat of somebody who sits, not lies. */
export function besideSeat(
  ctx: Context,
  here: { place: StationPlace } | undefined,
) {
  if (!here) return undefined;
  const { station, visit } = here.place,
    row = ctx.db.couchSeat?.characterId.find(visit.characterId),
    named = row && readSeatObject(row.objectId),
    seat = named && stationSeat(station, named.seatId);
  return seat && seat.spec.pose !== "lie"
    ? stationSeatExits(station, seat)[0]
    : undefined;
}
