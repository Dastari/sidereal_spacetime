/**
 * The shuttles of a station's visitors (#879), as `@sidereal/sim/station-shuttles` reads them from the
 * shared clock. Here only: which station is near enough to look at, and who else has the gate now.
 */
import type { DbConnection } from "@sidereal/net";
import {
  shuttleFit,
  shuttleGivesWay,
  shuttleVisits,
  type ShuttleVisit,
} from "@sidereal/sim/station-shuttles";
import {
  hostedStation,
  type CompiledStation,
} from "@sidereal/sim/station-structure";
import { around } from "./station-near";

type Db = DbConnection["db"];
/** Farther from the station nobody can tell them from a star, metres. */
const NEAR_M = 3000;
/** Who comes and who has to go is looked up so often. */
const LOOK_MS = 1000;

export interface ShuttleNow {
  stationId: string;
  station: CompiledStation;
  visit: ShuttleVisit;
  /** It gave way to another ship then. */
  leftMs?: number;
}
interface Watch {
  atMs: number;
  now: ShuttleNow[];
  /** These found the gate in use and stay away, also when it is free again. */
  stayAway: Set<string>;
}
const watches = new WeakMap<Db, Watch>();

export function shuttlesNow(db: Db, sharedMs: number): readonly ShuttleNow[] {
  let watch = watches.get(db);
  if (!watch)
    watches.set(db, (watch = { atMs: 0, now: [], stayAway: new Set() }));
  if (Math.abs(sharedMs - watch.atMs) < LOOK_MS) return watch.now;
  watch.atMs = sharedMs;
  const near = around(db),
    station = near && near.rangeM < NEAR_M && hostedStation(near.host);
  if (!station) {
    watch.now = [];
    return watch.now;
  }
  const { stationId } = near.host,
    taken = new Set<string>();
  for (const row of db.visibleStationBerths.iter())
    if (row.stationId === stationId) taken.add(row.berthId);
  const visits = shuttleVisits(station, sharedMs, sharedMs + LOOK_MS),
    next: ShuttleNow[] = [];
  for (const visit of visits) {
    const before = watch.now.find(
        (one) => one.visit.id === visit.id && one.stationId === stationId,
      ),
      away = shuttleGivesWay(station.plan, visit, taken);
    if (before) {
      if (away) before.leftMs ??= sharedMs;
      next.push(before);
    } else if (away) watch.stayAway.add(visit.id);
    else if (!watch.stayAway.has(visit.id) && shuttleFit(station.plan, visit))
      next.push({ stationId, station, visit });
  }
  for (const id of watch.stayAway)
    if (!visits.some((visit) => visit.id === id)) watch.stayAway.delete(id);
  // The same list while nothing changes.
  if (
    next.length !== watch.now.length ||
    next.some((one, i) => one !== watch.now[i])
  )
    watch.now = next;
  return watch.now;
}
