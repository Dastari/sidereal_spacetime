/**
 * The shuttles of a station's visitors (#879), as `@sidereal/sim/station-shuttles` reads them from the
 * shared clock. Here only: which station is near enough to look at, who else has the gate now, and
 * whom a shuttle has to fly around or to wait for.
 */
import type { DbConnection } from "@sidereal/net";
import { prefabById } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import { prefabEvaModel } from "@sidereal/sim/eva";
import { prefabIdOfExterior } from "@sidereal/sim/ship-exterior";
import { motionInStation } from "@sidereal/sim/station-docking";
import {
  type InTheWay,
  shuttleBestWay,
  shuttleClearFor,
  type ShuttleClock,
  shuttleFit,
  shuttleGivesWay,
  shuttlePhase,
  shuttlePose,
  shuttleStarts,
  shuttleTime,
  shuttleVisits,
  shuttleWaits,
  type ShuttleVisit,
  type ShuttleWay,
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
/** It waits when its way is free for less than this, seconds, and flies on when it is free for longer. */
const WAITS_S = 10,
  FLIES_ON_S = 12;
/** One that cannot come in turns back after this wait. */
const GIVES_UP_MS = 90_000;
/** A ship whose plan is not known, metres. */
const SOME_RADIUS_M = 20;

export interface ShuttleNow {
  stationId: string;
  station: CompiledStation;
  visit: ShuttleVisit;
  clock: ShuttleClock;
  way: ShuttleWay;
  /** It gave way to another ship then, in its own time. */
  leftMs?: number;
}
/** Where it is at a moment of the shared clock, and how the gate holds it. Its engines rest while it
 * waits. */
export function shuttlePoseAt(
  { station, visit, clock, way, leftMs }: ShuttleNow,
  sharedMs: number,
) {
  const { ownMs, rate } = shuttleTime(clock, sharedMs),
    pose = shuttlePose(station.plan, visit, ownMs, leftMs, way);
  return pose && { ...pose, thrust: pose.thrust * rate };
}
export const shuttlePhaseAt = (
  { visit, clock, leftMs }: ShuttleNow,
  sharedMs: number,
) => shuttlePhase(visit, shuttleTime(clock, sharedMs).ownMs, leftMs);

interface Watch {
  atMs: number;
  now: ShuttleNow[];
  /** These found the gate in use and stay away, also when it is free again. */
  stayAway: Set<string>;
}
const watches = new WeakMap<Db, Watch>();

/** The ships around the station that do not lie at one of its berths. */
function shipsAround(
  db: Db,
  host: NonNullable<ReturnType<typeof around>>["host"],
): InTheWay[] {
  const docked = new Set<string>();
  for (const row of db.visibleStationBerths.iter())
    if (row.state === "docked") docked.add(row.shipId);
  return [...db.visibleShipMotion.iter()].flatMap((row) => {
    if (docked.has(row.shipId)) return [];
    const { x, y, vx, vy } = motionInStation(host, row);
    if (Math.hypot(x, y) > NEAR_M) return [];
    const from = db.visibleShipDescriptions.shipId.find(row.shipId),
      id = from && prefabIdOfExterior(from.publishedExteriorAssetId),
      doc = id ? prefabById(id, from!.appearanceRevision) : undefined,
      radiusM = doc
        ? prefabEvaModel(doc, defaultPrefabComponentCatalog()).radiusM
        : SOME_RADIUS_M;
    return [{ x, y, vx, vy, radiusM }];
  });
}

/** One look of a shuttle at what is before it. */
function flies(one: ShuttleNow, others: InTheWay[], sharedMs: number) {
  const { station, visit, way } = one,
    { arrivesMs, staySeconds } = visit,
    { ownMs } = shuttleTime(one.clock, sharedMs),
    t = (ownMs - arrivesMs) / 1000,
    wait = (waits: boolean) =>
      (one.clock = shuttleWaits(one.clock, sharedMs, waits));
  if (one.leftMs !== undefined) return wait(false);
  // At the gate it looks out only when it is about to go, and then it can still choose.
  const inside = t >= 0 && t <= staySeconds;
  if (inside && t < staySeconds - 3) return wait(false);
  if (inside)
    way.outM = shuttleBestWay(station.plan, visit, staySeconds + 0.01, others);
  const clear = shuttleClearFor(
      station.plan,
      visit,
      inside ? staySeconds + 0.01 : t,
      others,
      t < 0 ? way.inM : way.outM,
    ),
    { waits, atMs } = one.clock;
  wait(clear < (waits ? FLIES_ON_S : WAITS_S));
  if (t < 0 && waits && one.clock.waits && sharedMs - atMs > GIVES_UP_MS)
    leaves(one, others, sharedMs);
}
/** It turns back, or goes from the gate, at once. */
function leaves(one: ShuttleNow, others: InTheWay[], sharedMs: number) {
  const { visit, station } = one,
    { ownMs } = shuttleTime(one.clock, sharedMs);
  if (ownMs < visit.arrivesMs + visit.staySeconds * 1000) {
    one.leftMs = ownMs;
    one.way.outM = shuttleBestWay(
      station.plan,
      visit,
      visit.staySeconds + 0.01,
      others,
    );
  }
  one.clock = shuttleWaits(one.clock, sharedMs, false);
}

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
    { stayAway } = watch,
    taken = new Set<string>();
  for (const row of db.visibleStationBerths.iter())
    if (row.stationId === stationId) taken.add(row.berthId);
  const visits = shuttleVisits(station, sharedMs, sharedMs + LOOK_MS),
    others = shipsAround(db, near.host),
    // One that had to wait is there longer than its visit.
    next = watch.now.filter(
      (one) =>
        one.stationId === stationId &&
        (shuttlePoseAt(one, sharedMs) ||
          shuttleTime(one.clock, sharedMs).ownMs < one.visit.arrivesMs),
    );
  for (const one of next)
    if (
      one.leftMs === undefined &&
      shuttleGivesWay(station.plan, one.visit, taken)
    )
      leaves(one, others, sharedMs);
    else flies(one, others, sharedMs);
  for (const visit of visits) {
    if (watch.now.some((one) => one.visit.id === visit.id)) continue;
    if (next.length || shuttleGivesWay(station.plan, visit, taken))
      stayAway.add(visit.id);
    else if (!stayAway.has(visit.id) && shuttleFit(station.plan, visit)) {
      const t = (sharedMs - visit.arrivesMs) / 1000,
        aside = shuttleBestWay(station.plan, visit, t, others),
        one = {
          ...{ stationId, station, visit, clock: shuttleStarts(sharedMs) },
          way: { inM: aside, outM: aside },
        };
      flies(one, others, sharedMs);
      next.push(one);
    }
  }
  for (const id of stayAway)
    if (!visits.some((visit) => visit.id === id)) stayAway.delete(id);
  // The same list while nothing changes.
  if (
    next.length !== watch.now.length ||
    next.some((one, i) => one !== watch.now[i])
  )
    watch.now = next;
  return watch.now;
}
