/**
 * (#3338) Server-side reader for broken screens and immediate same-step eviction.
 * Single place that reads broken `screen:<id>` panes from `surfaceDamage`; swap
 * to the `rules` lane helper here once merged.
 */
import type { InferSchema, ReducerCtx, ViewCtx } from "spacetimedb/server";
import {
  brokenScreensFromRows,
  isScreenIdBroken,
  NO_BROKEN_SCREENS,
  panesHaveBrokenScreen,
  pieceScreenIds,
  SCREEN_BROKEN_NOTICE,
  type SurfacePaneRow,
} from "@sidereal/sim/broken-screens";
import type { CompiledStation } from "@sidereal/sim/station-structure";
import type world from "./index";

export { SCREEN_BROKEN_NOTICE };

type Context = ReducerCtx<InferSchema<typeof world>>;
type ReadDb = Pick<ViewCtx<InferSchema<typeof world>>, "db">["db"];

function damageRowsFor(
  db: ReadDb,
  shipId: string,
  deckId?: string,
): Iterable<SurfacePaneRow> {
  const table = db.surfaceDamage;
  if (!table || !shipId) return [];
  if (deckId && table.by_visible_frame)
    return table.by_visible_frame.filter(JSON.stringify([shipId, deckId]));
  if (table.by_ship) return table.by_ship.filter(shipId);
  return [];
}

/**
 * Whether `screenId` is broken at `(shipId, deckId, roomId)`.
 * O(1) primary-key lookup when `roomId` and `deckId` are known; returns false
 * immediately with zero work if the room has no surface damage row.
 */
export function isScreenBroken(
  db: ReadDb,
  shipId: string,
  deckId: string | undefined,
  roomId: string | undefined,
  screenId: string,
): boolean {
  const table = db.surfaceDamage;
  if (!table || !shipId || !screenId) return false;
  if (deckId && roomId && table.id) {
    const row = table.id.find(JSON.stringify([shipId, deckId, roomId, ""]));
    if (row && panesHaveBrokenScreen(row.panes, screenId)) return true;
    return false;
  }
  for (const row of damageRowsFor(db, shipId, deckId)) {
    if (row.side) continue;
    if (panesHaveBrokenScreen(row.panes, screenId)) return true;
  }
  return false;
}

/**
 * All broken screen ids at a ship/station (or one deck of it).
 * Returns `NO_BROKEN_SCREENS` without allocating when nothing is broken.
 */
export function brokenScreensAt(
  db: ReadDb,
  shipId: string,
  deckId?: string,
): ReadonlySet<string> {
  if (!db.surfaceDamage || !shipId) return NO_BROKEN_SCREENS;
  return brokenScreensFromRows(damageRowsFor(db, shipId, deckId), {
    shipId,
    ...(deckId !== undefined && { deckId }),
  });
}

/** Whether a furnished station piece (`<room>/<piece>-<n>`) has a broken screen. */
export function isPieceScreenBroken(
  db: ReadDb,
  place: { stationId: string; deckId: string; station: CompiledStation },
  roomId: string,
  pieceId: string,
): boolean {
  if (!db.surfaceDamage) return false;
  const ids = pieceScreenIds(place.station, roomId, pieceId);
  if (!ids.length) return false;
  for (let i = 0; i < ids.length; i++) {
    if (isScreenBroken(db, place.stationId, place.deckId, roomId, ids[i]!))
      return true;
  }
  return false;
}

/**
 * Registered hooks so breaking or mending a screen immediately updates
 * watchers, screen sessions, terminal sessions and active readings without
 * circular module dependencies.
 */
type ScreenChangeHook = (
  ctx: Context,
  shipId: string,
  deckId: string,
  brokenIds: ReadonlySet<string>,
) => void;
type ScreenMendHook = (ctx: Context, shipId: string, deckId: string) => void;

const breakHooks: ScreenChangeHook[] = [];
const mendHooks: ScreenMendHook[] = [];

export function onScreensBroken(hook: ScreenChangeHook) {
  breakHooks.push(hook);
}
export function onScreensMended(hook: ScreenMendHook) {
  mendHooks.push(hook);
}

/**
 * Evicts everyone currently using any of `brokenIds` in the same reducer/step.
 */
export function notifyScreensBroken(
  ctx: Context,
  shipId: string,
  deckId: string,
  brokenIds: ReadonlySet<string>,
) {
  if (!brokenIds.size) return;
  const { db } = ctx;
  if (db.screenUse) {
    for (const row of [...db.screenUse.by_ship.filter(shipId)]) {
      if (isScreenIdBroken(brokenIds, row.screenId))
        db.screenUse.characterId.delete(row.characterId);
    }
  }
  for (const hook of breakHooks) hook(ctx, shipId, deckId, brokenIds);
}

export function notifyScreensMended(
  ctx: Context,
  shipId: string,
  deckId: string,
) {
  for (const hook of mendHooks) hook(ctx, shipId, deckId);
}
