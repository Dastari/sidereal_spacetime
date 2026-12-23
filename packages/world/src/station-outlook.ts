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
  type StationOutlook,
} from "@sidereal/sim/station-outlook";
import type { InferSchema, ReducerCtx } from "spacetimedb/server";
import type world from "./index";
import { stationPassages } from "./station-passages";
import { stationPlaceOf, type StationReadContext } from "./station-visit";
import { stationRoomsInView } from "./station-ways";

type Db = ReducerCtx<InferSchema<typeof world>>["db"];

function outlookOf(
  ctx: StationReadContext,
  characterId: string,
): StationOutlook {
  const place = stationPlaceOf(ctx, characterId);
  if (!place) return NO_OUTLOOK;
  const { station, stationId, deck, x, y } = place;
  if (
    !place.visit.linkId &&
    !station.roomAt(deck, x, y) &&
    hatchBehind(station.plan, { deck, x, y })
  )
    return WHOLE_OUTLOOK;
  return stationOutlook(
    station,
    stationRoomsInView(ctx, place),
    stationPassages(ctx, stationId).doors,
  );
}

/** Before the contacts are measured (ship-place.ts). Returns whether anybody sees something else. */
export function syncOutlooks(
  db: Db,
  connected: readonly { id: string }[],
): boolean {
  const table = db.stationOutlook,
    left = new Set([...table.iter()].map((row) => row.characterId));
  let changed = false;
  for (const { id: characterId } of connected) {
    const visit = db.stationVisit.characterId.find(characterId);
    if (!visit) continue;
    const old = table.characterId.find(characterId),
      { stationId } = visit,
      outlookJson = JSON.stringify(outlookOf({ db }, characterId));
    left.delete(characterId);
    if (old?.stationId === stationId && old.outlookJson === outlookJson)
      continue;
    changed = true;
    const row = { characterId, stationId, outlookJson };
    if (old) table.characterId.update(row);
    else table.insert(row);
  }
  for (const id of left) table.characterId.delete(id);
  return changed;
}
