/**
 * (#3338) Which screens are broken now, from the `screen:<id>` stage-3 panes in
 * `surface_damage`. Shared by server rules, renderer state and client UI.
 * Nothing is allocated or looped when no pane is broken.
 */
import { stationPieceRows } from "@sidereal/content/station-things";
import { deviceGlasses } from "@sidereal/content/station-screen-glass";
import {
  brokenScreenIds,
  EMPTY_BROKEN_SCREENS,
  GLASS_BROKEN,
} from "./breakable-glass";
import { stationPageScreens } from "./page-screens";
import { type CompiledStation, wingToStation } from "./station-structure";

export const SCREEN_BROKEN_NOTICE = "This screen is broken";
export const SCREEN_PANE_PREFIX = "screen:";

export interface SurfacePaneHit {
  readonly targetId: string;
  readonly hits: number;
}

export interface SurfacePaneRow {
  readonly shipId?: string;
  readonly deckId?: string;
  readonly roomId?: string;
  readonly side?: string;
  readonly panes: readonly SurfacePaneHit[];
}

/** Shared empty set so intact places allocate nothing. */
export const NO_BROKEN_SCREENS: ReadonlySet<string> = EMPTY_BROKEN_SCREENS;

export const screenPaneId = (screenId: string): string =>
  screenId.startsWith(SCREEN_PANE_PREFIX)
    ? screenId
    : SCREEN_PANE_PREFIX + screenId;

export const screenIdFromPane = (targetId: string): string | undefined =>
  targetId.startsWith(SCREEN_PANE_PREFIX)
    ? targetId.slice(SCREEN_PANE_PREFIX.length)
    : undefined;

/**
 * Whether `screenId` is broken in `broken`.
 * Matches both `foo/side` and `page:foo/side` for ship starboard desk screens.
 */
export function isScreenIdBroken(
  broken: ReadonlySet<string> | undefined,
  screenId: string,
): boolean {
  if (!broken || broken.size === 0) return false;
  if (broken.has(screenId)) return true;
  if (screenId.startsWith("page:") && screenId.endsWith("/side"))
    return broken.has(screenId.slice(5));
  if (screenId.endsWith("/side")) return broken.has("page:" + screenId);
  return false;
}

/** Fast check against a single row's `panes` array without allocating a Set. */
export function panesHaveBrokenScreen(
  panes: readonly SurfacePaneHit[] | undefined,
  screenId: string,
): boolean {
  if (!panes?.length) return false;
  const direct = screenPaneId(screenId);
  const alt =
    screenId.startsWith("page:") && screenId.endsWith("/side")
      ? screenPaneId(screenId.slice(5))
      : screenId.endsWith("/side")
        ? screenPaneId("page:" + screenId)
        : undefined;
  for (let i = 0; i < panes.length; i++) {
    const p = panes[i]!;
    if (p.hits < GLASS_BROKEN) continue;
    if (p.targetId === direct || (alt !== undefined && p.targetId === alt))
      return true;
  }
  return false;
}

/**
 * Collects broken screen ids from damage rows.
 * Returns `NO_BROKEN_SCREENS` without allocation when nothing is broken.
 */
export function brokenScreensFromRows(
  rows: Iterable<SurfacePaneRow>,
  filter?: { shipId?: string; deckId?: string; roomId?: string },
): ReadonlySet<string> {
  if (!filter) {
    let any = false;
    const interior: SurfacePaneRow[] = [];
    for (const row of rows) {
      if (row.side || !row.panes.length) continue;
      any = true;
      interior.push(row);
    }
    return any ? brokenScreenIds(interior) : NO_BROKEN_SCREENS;
  }
  let matched: SurfacePaneRow[] | undefined;
  for (const row of rows) {
    if (row.side || !row.panes.length) continue;
    if (filter.shipId !== undefined && row.shipId !== filter.shipId) continue;
    if (filter.deckId !== undefined && row.deckId !== filter.deckId) continue;
    if (filter.roomId !== undefined && row.roomId !== filter.roomId) continue;
    (matched ??= []).push(row);
  }
  return matched ? brokenScreenIds(matched) : NO_BROKEN_SCREENS;
}

const pieceScreenCache = new WeakMap<
  CompiledStation,
  Map<string, readonly string[]>
>();

/**
 * Screen ids attached to a furnished station piece (`<room>/<piece>-<n>`).
 * Cached per station so lookups do not scan screens repeatedly.
 */
export function pieceScreenIds(
  station: CompiledStation,
  roomId: string,
  pieceId: string,
): readonly string[] {
  let byKey = pieceScreenCache.get(station);
  if (!byKey) pieceScreenCache.set(station, (byKey = new Map()));
  const key = `${roomId}\0${pieceId}`;
  const cached = byKey.get(key);
  if (cached) return cached;
  const ids: string[] = [];
  const room = station.rooms.get(roomId);
  const wing = room && station.plan.wings.find((w) => w.id === room.wing);
  if (room && wing && station.furnish) {
    const rows = stationPieceRows(station.furnish, roomId);
    const index = rows.findIndex((entry) => entry.id === pieceId);
    if (index >= 0) {
      const row = rows[index]!.row;
      const [piece, px, py, pz, turn] = row;
      const devices = deviceGlasses(piece, [px, py, pz], turn);
      for (let slot = 0; slot < devices.length; slot++)
        ids.push(`device:${roomId}:${index}:${slot}`);
      const [sx, sy] = wingToStation(wing, [px, py]);
      for (const page of stationPageScreens(station)) {
        if (page.room !== roomId || page.deck !== room.deck) continue;
        if (ids.includes(page.id)) continue;
        if (Math.hypot(page.at[0] - sx, page.at[1] - sy) < 0.65)
          ids.push(page.id);
      }
    }
  }
  byKey.set(key, ids);
  return ids;
}
