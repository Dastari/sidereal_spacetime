/**
 * What each character knows of a station (#1808). They learn by looking and by reading signs, and all
 * public places at once from a map kiosk or a computer. The rules are in `@sidereal/sim/station-map`.
 */
import {
  SenderError,
  type InferSchema,
  type ReducerCtx,
  type ViewCtx,
} from "spacetimedb/server";
import {
  KIOSK_REACH_M,
  learnRooms,
  mapSourceDistance,
  NOTHING_KNOWN,
  roomsOnSigns,
  stationMapRooms,
  stationMapScope,
} from "@sidereal/sim/station-map";
import { activeCharacterFor } from "./active-character";
import { isScreenBroken, SCREEN_BROKEN_NOTICE } from "./broken-screens";
import type world from "./index";
import {
  stationPeople,
  stationPlace,
  stationPlaceOf,
  stationStructureOf,
} from "./station-visit";
import { stationRoomsInView } from "./station-ways";

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadContext = Pick<ViewCtx<InferSchema<typeof world>>, "db" | "sender">;

/** Somebody looks round in another room or on another deck, after a few steps, and now and then where
 * they stand, for a door that opened. Kept in memory: if it is lost, the next step looks again. */
const LOOK_STEPS_M = 2,
  LOOK_MS = 3_000,
  /** Whether they moved is asked no more often than this. */
  ASK_MS = 400;
const looked = new Map<
  string,
  { asked: number; ms: number; where: string; x: number; y: number }
>();
/** They walk on while the message travels. */
const REACH_SLACK_M = 0.6;

/** Adds rooms to what a character knows of a station. Writes nothing when nothing is new. A note, a talk
 * or a screen that tells of a place may call this too. */
export function learnStationRooms(
  ctx: Context,
  characterId: string,
  stationId: string,
  add: {
    seen?: Iterable<string>;
    told?: Iterable<string>;
    /** The whole map, as a kiosk or a staff computer gives it. */
    all?: "public" | "staff";
  },
): boolean {
  const rows = ctx.db.characterStationMap,
    plan = rows && stationStructureOf(ctx, stationId)?.plan;
  if (!plan) return false;
  const key = `${characterId}|${stationId}`,
    old = rows.key.find(key),
    next = learnRooms(plan, old ?? NOTHING_KNOWN, {
      seen: [
        ...(add.seen ?? []),
        ...(add.all ? stationMapRooms(plan, add.all) : []),
      ],
      told: add.told,
    });
  if (!next) return false;
  const host = ctx.db.stationPlanHost.stationId.find(stationId),
    owner = ctx.db.character.id.find(characterId)?.owner;
  if (!host || !owner) return false;
  const row = {
    key,
    characterId,
    owner,
    stationId,
    planId: host.planId,
    planRevision: host.planRevision,
    name: host.name,
    seen: [...next.seen],
    told: [...next.told],
  };
  if (old) rows.key.update(row);
  else rows.insert(row);
  return true;
}

/** Once per world step for a station with people on it. */
export function stepStationMaps(ctx: Context, stationId: string) {
  if (!ctx.db.characterStationMap) return;
  const now = Number(ctx.timestamp.microsSinceUnixEpoch) / 1000;
  for (const { body } of stationPeople(ctx, stationId, "*")) {
    if (!body.connected) continue;
    const last = looked.get(body.id);
    if (last && now >= last.asked && now - last.asked < ASK_MS) continue;
    const place = stationPlace(ctx, body);
    if (!place) continue;
    const { deck, room, x, y } = place,
      where = `${stationId}/${deck}/${room}`;
    if (
      last?.where === where &&
      now >= last.ms &&
      now - last.ms < LOOK_MS &&
      Math.hypot(x - last.x, y - last.y) < LOOK_STEPS_M
    ) {
      last.asked = now;
      continue;
    }
    looked.set(body.id, { asked: now, ms: now, where, x, y });
    const seen = stationRoomsInView(ctx, place, 0, 0);
    learnStationRooms(ctx, body.id, stationId, {
      seen,
      told: room
        ? roomsOnSigns(place.station, { deck, room, x, y }, seen)
        : undefined,
    });
  }
}
export function forgetLook(characterId: string) {
  looked.delete(characterId);
}

/** Somebody opened the map of the station at a kiosk or a computer: they know what it shows. */
export function takeStationMap(
  ctx: Context,
  { fixtureId }: { fixtureId: string },
) {
  const actor = activeCharacterFor(ctx.db, ctx.sender),
    place = actor && stationPlaceOf(ctx, actor.id);
  if (!place) throw new SenderError("You are not on a station");
  const { station, stationId, deck, room, x, y } = place,
    fixture = station.plan.fixtures.find(({ id }) => id === fixtureId),
    scope = fixture && stationMapScope(station.plan, fixture);
  if (!scope) throw new SenderError("There is no map of the station here");
  if (
    room !== fixture.room ||
    mapSourceDistance(station, fixture, { deck, x, y }) >
      KIOSK_REACH_M + REACH_SLACK_M
  )
    throw new SenderError("Go closer to read the map");
  // A berth board has no glass that breaks.
  if (fixture.kind !== "berth-board") {
    const screenId =
      fixture.kind === "map-kiosk"
        ? `kiosk:${fixture.id}`
        : `console:${fixture.id}:map`;
    if (isScreenBroken(ctx.db, stationId, place.deckId, fixture.room, screenId))
      throw new SenderError(SCREEN_BROKEN_NOTICE);
  }
  learnStationRooms(ctx, actor.id, stationId, { all: scope });
}

/** Every station that the character who plays now remembers. */
export function ownStationMaps(ctx: ReadContext) {
  const id =
    ctx.db.activeCharacterSession.owner.find(ctx.sender)?.characterId ??
    activeCharacterFor(ctx.db, ctx.sender)?.id;
  if (id === undefined) return [];
  return [...ctx.db.characterStationMap.by_character.filter(id)]
    .filter(({ owner }) => owner.isEqual(ctx.sender))
    .map(({ stationId, planId, planRevision, name, seen, told }) => ({
      stationId,
      planId,
      planRevision,
      name,
      seen,
      told,
    }));
}
