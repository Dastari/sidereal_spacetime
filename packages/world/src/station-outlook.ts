/**
 * Works out for everybody on a station what they see of space, at the end of the world step (#797).
 * `space-sight.ts` reads it. A row changes with the rooms in view and the open hatches, not with
 * every step they walk, so the views that ask it seldom run again.
 */
import { hatchBehind } from "@sidereal/sim/station-airlock";
import {
  NO_OUTLOOK,
  WHOLE_OUTLOOK,
  stationOutlook,
} from "@sidereal/sim/station-outlook";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { stationPassages } from "./station-passages";
import { stationPlaceOf, type StationReadContext } from "./station-visit";
import { stationRoomsInView } from "./station-ways";
import { openForSight } from "./station-sight-changes";

/** A door opens when somebody is 3 m from it, and their picture shows the next room at once. What the
 * windows there show is sent from this far on: half a second before, also when they run. */
const DOOR_AHEAD_M = 6.5;

type Db = ReducerCtx<InferSchema<typeof world>>["db"];

type Windows = Map<
  string,
  {
    sightDoors: ReadonlySet<string>;
    doors: ReadonlySet<string>;
    /** Both and the locked doors in words, to know them again at the next step. */
    key: string;
  }
>;
/** Most people on a station stand still while no door moves: their last answer, and what it hangs on. */
const stood = new Map<
  string,
  { station: object; on: string; x: number; y: number; json: string }
>();
function outlookOf(
  ctx: StationReadContext,
  characterId: string,
  windows?: Windows,
): string {
  const place = stationPlaceOf(ctx, characterId);
  if (!place) return JSON.stringify(NO_OUTLOOK);
  const { station, stationId, deck, x, y } = place;
  if (
    !place.visit.linkId &&
    !station.roomAt(deck, x, y) &&
    hatchBehind(station.plan, { deck, x, y })
  )
    return JSON.stringify(WHOLE_OUTLOOK);
  // No door or berth changes while these windows are measured.
  let openings = windows?.get(stationId);
  if (windows && !openings) {
    const sightDoors = openForSight(ctx.db, stationId, station),
      { doors } = stationPassages(ctx, stationId),
      // Nobody looks ahead through a door that will not open.
      locked = [
        ...(ctx.db.stationDoorState?.by_station.filter(stationId) ?? []),
      ].flatMap((row) => (row.locked ? [row.wayId] : []));
    openings = {
      ...{ sightDoors, doors },
      key: [sightDoors, doors, locked]
        .map((ids) => [...ids].sort().join())
        .join(";"),
    };
    windows.set(stationId, openings);
  }
  // In a lift the rooms in view also change with the cabin.
  const on = openings && !place.visit.linkId ? deck + ";" + openings.key : "",
    last = on ? stood.get(characterId) : undefined;
  if (
    last?.on === on &&
    last.station === station &&
    last.x === x &&
    last.y === y
  )
    return last.json;
  const outlook = stationOutlook(
      station,
      stationRoomsInView(
        openings ? { db: ctx.db, sightDoors: openings.sightDoors } : ctx,
        place,
        DOOR_AHEAD_M,
      ),
      openings?.doors ?? stationPassages(ctx, stationId).doors,
    ),
    room = station.roomAt(deck, x, y)?.id,
    // A ship of a type they have not seen yet takes a while to load, so they get those in the bays
    // next door too, behind a shut door. They stand still and cost next to nothing.
    bays = new Set([
      ...outlook.bays,
      ...station.decks
        .get(deck)!
        .openings.flatMap(({ rooms }) =>
          room && rooms.includes(room) ? rooms : [],
        )
        .filter((id) => station.rooms.get(id)?.kind === "bay"),
    ]);
  const json = JSON.stringify({ ...outlook, bays: [...bays].sort() });
  if (on) {
    if (stood.size >= 1024) stood.clear();
    stood.set(characterId, { station, on, x, y, json });
  }
  return json;
}

/** For somebody who arrives between two steps: until the next one they would see nothing of space,
 * and every ship near would go and come back. */
export function startOutlook(ctx: { db: Db }, characterId: string) {
  // Small test stand-ins have no such table.
  if (ctx.db.stationOutlook && save(ctx.db, characterId))
    // Measured by what they saw before; the next step fills it in again.
    ctx.db.spaceContacts?.observerId.delete(characterId);
}
function save(
  db: Db,
  characterId: string,
  windows?: Windows,
  old = db.stationOutlook.characterId.find(characterId),
): boolean {
  const table = db.stationOutlook,
    visit = db.stationVisit.characterId.find(characterId);
  if (!visit) return false;
  const { stationId } = visit,
    outlookJson = outlookOf({ db }, characterId, windows);
  if (old?.stationId === stationId && old.outlookJson === outlookJson)
    return false;
  const row = { characterId, stationId, outlookJson };
  if (old) table.characterId.update(row);
  else table.insert(row);
  return true;
}

/** Before the contacts are measured (ship-place.ts). Returns whether anybody sees something else. */
export function syncOutlooks(
  db: Db,
  connected: readonly { id: string }[],
): boolean {
  const table = db.stationOutlook,
    left = new Map([...table.iter()].map((row) => [row.characterId, row]));
  const windows: Windows = new Map();
  let changed = false;
  for (const { id } of connected) {
    if (!db.stationVisit.characterId.find(id)) continue;
    if (save(db, id, windows, left.get(id) ?? null)) changed = true;
    left.delete(id);
  }
  for (const id of left.keys()) table.characterId.delete(id);
  return changed;
}
