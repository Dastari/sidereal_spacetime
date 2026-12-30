/**
 * Works out for everybody on a station what they see of space, at the end of the world step (#797).
 * `space-sight.ts` reads it. A row changes with the rooms in view and the open hatches, not with
 * every step they walk, so the views that ask it seldom run again.
 */
import { hatchBehind } from "@sidereal/sim/station-airlock";
import { pointToSegmentDistance2D } from "@sidereal/sim/ship-service-routes";
import {
  NO_OUTLOOK,
  WHOLE_OUTLOOK,
  stationOutlook,
} from "@sidereal/sim/station-outlook";
import { stationToWing } from "@sidereal/sim/station-structure";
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
    locked: ReadonlySet<string>;
    /** Both and the locked doors in words, to know them again at the next step. */
    key: string;
  }
>;
/** Most people on a station stand still or stay in the same visibility cell while no door moves. */
const stood = new Map<
  string,
  { station: object; on: string; cellKey: string; json: string }
>();
/** Per-table remembered outlook rows so unchanged walkers skip reading `station_outlook` between sweeps. */
const savedOutlooks = new WeakMap<
  object,
  Map<string, { stationId: string; json: string }>
>();
function outlookCellKey(
  station: NonNullable<ReturnType<typeof stationPlaceOf>>["station"],
  deck: number,
  x: number,
  y: number,
  room: string | undefined,
  locked: ReadonlySet<string>,
) {
  let cell: string;
  if (!room || room.startsWith("joint:")) cell = `${x},${y}`;
  else {
    const info = station.rooms.get(room),
      wing = info && station.plan.wings.find(({ id }) => id === info.wing);
    if (wing) {
      const [lx, ly] = stationToWing(wing, [x, y]);
      cell = `${Math.floor(lx)},${Math.floor(ly)}`;
    } else cell = `${x},${y}`;
  }
  let ahead = "";
  for (const { id, kind, a, b } of station.decks.get(deck)?.openings ?? []) {
    if (
      kind !== "berth" &&
      !locked.has(id) &&
      pointToSegmentDistance2D(x, y, ...a, ...b) <= DOOR_AHEAD_M
    )
      ahead = ahead ? ahead + "," + id : id;
  }
  return `${room ?? ""}|${cell}|${ahead}`;
}
function outlookOf(
  ctx: StationReadContext,
  characterId: string,
  windows?: Windows,
): string {
  const place = stationPlaceOf(ctx, characterId);
  if (!place) return JSON.stringify(NO_OUTLOOK);
  const { station, stationId, deck, x, y } = place;
  const room = station.roomAt(deck, x, y)?.id;
  if (!place.visit.linkId && !room && hatchBehind(station.plan, { deck, x, y }))
    return JSON.stringify(WHOLE_OUTLOOK);
  // No door or berth changes while these windows are measured.
  let openings = windows?.get(stationId);
  if (windows && !openings) {
    const sightDoors = openForSight(ctx.db, stationId, station),
      { doors } = stationPassages(ctx, stationId),
      // Nobody looks ahead through a door that will not open.
      lockedList = [
        ...(ctx.db.stationDoorState?.by_station.filter(stationId) ?? []),
      ].flatMap((row) => (row.locked ? [row.wayId] : [])),
      locked = new Set(lockedList);
    openings = {
      ...{ sightDoors, doors, locked },
      key: [sightDoors, doors, lockedList]
        .map((ids) => [...ids].sort().join())
        .join(";"),
    };
    windows.set(stationId, openings);
  }
  // In a lift the rooms in view also change with the cabin.
  const on = openings && !place.visit.linkId ? deck + ";" + openings.key : "",
    cellKey =
      on && openings
        ? outlookCellKey(station, deck, x, y, room, openings.locked)
        : "",
    last = on ? stood.get(characterId) : undefined;
  if (
    last &&
    last.on === on &&
    last.station === station &&
    last.cellKey === cellKey
  )
    return last.json;
  const outlook = stationOutlook(
      station,
      stationRoomsInView(
        openings
          ? {
              db: ctx.db,
              sightDoors: openings.sightDoors,
              lockedDoors: openings.locked,
            }
          : ctx,
        place,
        DOOR_AHEAD_M,
      ),
      openings?.doors ?? stationPassages(ctx, stationId).doors,
    ),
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
    stood.set(characterId, { station, on, cellKey, json });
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
function savedMapOf(table: object) {
  let map = savedOutlooks.get(table);
  if (!map) {
    map = new Map();
    savedOutlooks.set(table, map);
  }
  return map;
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
  const saved = savedMapOf(table);
  saved.set(characterId, { stationId, json: outlookJson });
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
  sweep = true,
): boolean {
  const table = db.stationOutlook,
    saved = savedMapOf(table);
  const windows: Windows = new Map();
  let changed = false;
  if (!sweep && typeof table.count === "function") {
    let visitors = 0;
    let allSavedMatch = true;
    const seen = new Set<string>();
    for (const { id } of connected) {
      const visit = db.stationVisit.characterId.find(id);
      if (!visit) continue;
      visitors++;
      seen.add(id);
      const prior = saved.get(id);
      const outlookJson = outlookOf({ db }, id, windows);
      if (
        prior &&
        prior.stationId === visit.stationId &&
        prior.json === outlookJson
      )
        continue;
      allSavedMatch = false;
      const old = table.characterId.find(id);
      saved.set(id, { stationId: visit.stationId, json: outlookJson });
      if (
        old?.stationId !== visit.stationId ||
        old.outlookJson !== outlookJson
      ) {
        const row = {
          characterId: id,
          stationId: visit.stationId,
          outlookJson,
        };
        if (old) table.characterId.update(row);
        else table.insert(row);
        changed = true;
      }
    }
    if (allSavedMatch && table.count() === BigInt(visitors)) return changed;
    if (table.count() !== BigInt(visitors)) {
      for (const row of [...table.iter()])
        if (!seen.has(row.characterId)) {
          table.characterId.delete(row.characterId);
          saved.delete(row.characterId);
        }
    }
    return changed;
  }
  const left = new Map([...table.iter()].map((row) => [row.characterId, row]));
  saved.clear();
  for (const { id } of connected) {
    if (!db.stationVisit.characterId.find(id)) continue;
    if (save(db, id, windows, left.get(id) ?? null)) changed = true;
    left.delete(id);
  }
  for (const id of left.keys()) {
    table.characterId.delete(id);
    saved.delete(id);
  }
  return changed;
}
