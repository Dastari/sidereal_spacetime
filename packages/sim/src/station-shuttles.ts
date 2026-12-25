/**
 * The shuttles that bring and fetch the visitors of a station (#879). Like the visitors themselves a
 * pure rule over the clock that all players share: no row, no message and no step on the server.
 *
 * They are scenery and never keep a berth from anybody. They use only the gates of the liner hall,
 * which the station refuses to small ships of players; when a large one is given a gate, or a
 * delivery, the shuttle leaves at once, or does not come at all.
 */
import { prefabById, SHUTTLES } from "@sidereal/content/prefabs";
import { defaultPrefabComponentCatalog } from "@sidereal/content/ship-prefab-catalog";
import type { PostRound } from "@sidereal/content/station-rounds";
import type { StationPlan } from "@sidereal/content/station-plan";
import { prefabEvaModel } from "./eva";
import {
  DELIVERY_SHIP,
  deliveryShipPhase,
  deliveryShipPose,
} from "./station-delivery-ship";
import {
  berthGroup,
  fitBerth,
  shipBerths,
  shipDockProfile,
  type BerthFit,
} from "./station-docking";
import { stationPosts } from "./station-posts";
import type { CompiledStation } from "./station-structure";
import { roundTimes } from "./station-visitors";

const { wayInSeconds, wayOutSeconds } = DELIVERY_SHIP;
/** Between the ship at the gate and the visitors in its door, seconds. */
const BEFORE_S = 20,
  AFTER_S = 12,
  /** From the wall to where somebody walks out of the gate, metres. */
  GATE_M = 3;

export interface ShuttleVisit {
  id: string;
  berthId: string;
  /** Prefab of the ship. */
  ship: string;
  arrivesMs: number;
  staySeconds: number;
}
interface Line {
  party: string;
  round: PostRound;
  berthId: string;
  /** The last of the party is this much behind the first, seconds. */
  behindS: number;
}
/** The gate for ships that a round begins and ends at. */
export const visitorBerth = (
  { plan }: CompiledStation,
  { deck, ways }: PostRound,
) =>
  shipBerths(plan).find(
    ({ kind, at, room }) =>
      kind === "gate" &&
      plan.rooms.find(({ id }) => id === room)?.deck === deck &&
      Math.hypot(at[0] - ways[0]![0]![0], at[1] - ways[0]![0]![1]) < GATE_M,
  );
const lines = new WeakMap<CompiledStation, readonly Line[]>();
/** The parties that come through a gate for ships, and through which one. */
function linesOf(station: CompiledStation): readonly Line[] {
  let found = lines.get(station);
  if (found) return found;
  const parties = new Map<string, Line>();
  for (const { round } of stationPosts(station.plan)) {
    const gate = round?.everyMinutes && visitorBerth(station, round);
    if (!round || !gate) continue;
    const line = parties.get(round.party);
    if (!line || round.behindS < line.round.behindS)
      parties.set(round.party, {
        party: round.party,
        round,
        berthId: gate.id,
        behindS: Math.max(round.behindS, line?.behindS ?? 0),
      });
    else line.behindS = Math.max(round.behindS, line.behindS);
  }
  lines.set(station, (found = [...parties.values()]));
  return found;
}

/** The visits whose ship is to be seen at some time between the two, the earliest first. Of two that
 * want the gates at the same time only the first comes: one hall, one shuttle. */
export function shuttleVisits(
  station: CompiledStation,
  fromMs: number,
  toMs: number,
): ShuttleVisit[] {
  const visits: ShuttleVisit[] = [];
  // An earlier one may hold the gate for the first that counts.
  const early = fromMs - 5 * 60_000;
  for (const { party, round, berthId, behindS } of linesOf(station)) {
    const { periodMs, lengthMs, startMs } = roundTimes(round, early);
    for (let start = startMs; start < toMs + 120_000; start += periodMs) {
      const n = Math.round(start / periodMs),
        ship = SHUTTLES[(n + party.length) % SHUTTLES.length]!;
      for (const [what, at] of [
        ["brings", start],
        ["fetches", start + lengthMs],
      ] as const)
        visits.push({
          id: `${party}/${n}/${what}`,
          berthId,
          ship,
          arrivesMs: at - BEFORE_S * 1000,
          staySeconds: BEFORE_S + behindS + AFTER_S,
        });
    }
  }
  visits.sort((a, b) => a.arrivesMs - b.arrivesMs || (a.id < b.id ? -1 : 1));
  const goneMs = (v: ShuttleVisit) =>
      v.arrivesMs + (v.staySeconds + wayOutSeconds) * 1000,
    seenMs = (v: ShuttleVisit) => v.arrivesMs - wayInSeconds * 1000;
  let free = -Infinity;
  return visits
    .filter((v) => {
      if (seenMs(v) < free) return false;
      free = goneMs(v);
      return true;
    })
    .filter((v) => goneMs(v) > fromMs && seenMs(v) < toMs);
}

const fits = new WeakMap<StationPlan, Map<string, BerthFit | undefined>>();
/** Its place at the gate. Not `fitBerth` alone: that one keeps the gate for large ships, and a shuttle
 * that gives way takes it from none of them. */
export function shuttleFit(
  plan: StationPlan,
  { berthId, ship }: Pick<ShuttleVisit, "berthId" | "ship">,
): BerthFit | undefined {
  let known = fits.get(plan);
  if (!known) fits.set(plan, (known = new Map()));
  const key = `${berthId} ${ship}`;
  if (!known.has(key)) {
    const doc = prefabById(ship),
      model = doc && prefabEvaModel(doc, defaultPrefabComponentCatalog()),
      result =
        model &&
        fitBerth(plan, berthId, {
          ...shipDockProfile(model, doc!.sizeClass),
          shipClass: "L",
        });
    known.set(key, result?.ok ? result.fit : undefined);
  }
  return known.get(key);
}

/** Somebody else has the gate, or a gate of the same hall. */
export const shuttleGivesWay = (
  plan: StationPlan,
  { berthId }: Pick<ShuttleVisit, "berthId">,
  taken: ReadonlySet<string>,
) => berthGroup(plan, berthId).some((id) => taken.has(id));

/** How far its way in and its way out swing to one side of the berth, metres. */
export interface ShuttleWay {
  inM: number;
  outM: number;
}
/** Straight if it can, else round to one side or the other. */
export const SHUTTLE_ASIDE_M = [0, 45, -45, 90, -90];
/** So much stays free between the two hulls, metres. */
const CLEAR_M = 6,
  /** Where a ship that flies will be is known for so long, seconds; and what is still, m/s. */
  AHEAD_S = 12,
  STILL_M_S = 2;
/** Another ship, in the frame of the station. */
export interface InTheWay {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radiusM: number;
}
/** How long it can fly on, `t` seconds after its arrival, until another ship is in its way, seconds. */
export function shuttleClearFor(
  plan: StationPlan,
  visit: ShuttleVisit,
  t: number,
  others: readonly InTheWay[],
  asideM: number,
): number {
  const fit = shuttleFit(plan, visit),
    doc = prefabById(visit.ship);
  if (!fit || !doc || !others.length) return Infinity;
  const { radiusM } = prefabEvaModel(doc, defaultPrefabComponentCatalog()),
    end = t < 0 ? 0 : visit.staySeconds + wayOutSeconds;
  for (let ahead = 0; t + ahead <= end; ahead++) {
    const pose = deliveryShipPose(
      plan,
      visit.berthId,
      fit.pose,
      t + ahead,
      visit.staySeconds,
      asideM,
      false,
    );
    for (const o of pose ? others : []) {
      const still = Math.hypot(o.vx, o.vy) < STILL_M_S,
        s = still ? 0 : ahead;
      if (
        (still || ahead <= AHEAD_S) &&
        Math.hypot(o.x + o.vx * s - pose!.x, o.y + o.vy * s - pose!.y) <
          radiusM + o.radiusM + CLEAR_M
      )
        return ahead;
    }
  }
  return Infinity;
}
/** The way that is free the longest, the straightest of them first. */
export function shuttleBestWay(
  plan: StationPlan,
  visit: ShuttleVisit,
  t: number,
  others: readonly InTheWay[],
): number {
  let best = 0,
    most = -1;
  for (const asideM of SHUTTLE_ASIDE_M) {
    const clear = shuttleClearFor(plan, visit, t, others, asideM);
    if (clear > most) [best, most] = [asideM, clear];
    if (clear === Infinity) break;
  }
  return best;
}

/** The time of a shuttle: it stands still while the shuttle waits, and slows down and starts again
 * so softly that it does the same. */
export interface ShuttleClock {
  atMs: number;
  ownMs: number;
  rate: number;
  waits: boolean;
}
const RAMP_S = 3;
export const shuttleStarts = (nowMs: number): ShuttleClock => ({
  atMs: nowMs,
  ownMs: nowMs,
  rate: 1,
  waits: false,
});
export function shuttleTime(
  { atMs, ownMs, rate, waits }: ShuttleClock,
  nowMs: number,
) {
  const dt = (nowMs - atMs) / 1000,
    to = waits ? 0 : 1,
    ramp = Math.abs(to - rate) * RAMP_S,
    s = Math.min(Math.max(0, dt), ramp),
    then = rate + (Math.sign(to - rate) * s) / RAMP_S;
  return {
    ownMs:
      ownMs +
      1000 * (((rate + then) / 2) * s + (dt < 0 ? rate * dt : then * (dt - s))),
    rate: then,
  };
}
/** The same clock from now on with or without a wait. */
export const shuttleWaits = (
  clock: ShuttleClock,
  nowMs: number,
  waits: boolean,
): ShuttleClock =>
  clock.waits === waits
    ? clock
    : { atMs: nowMs, ...shuttleTime(clock, nowMs), waits };

/** After it has given way it is on the way out again in this time, seconds; far outside, where it is
 * fast, the turn is wider by up to `WIDE_S`. */
const TURN_S = 9,
  WIDE_S = 30;
/** Where it is, and how hard its engines push. `leftMs`: it had to give way then. Both times are its
 * own (`shuttleTime`), and `way` how far its two ways swing aside. */
export function shuttlePose(
  plan: StationPlan,
  visit: ShuttleVisit,
  nowMs: number,
  leftMs?: number,
  way?: ShuttleWay,
) {
  const fit = shuttleFit(plan, visit);
  if (!fit) return;
  const { berthId, staySeconds, arrivesMs } = visit,
    at = (t: number) =>
      deliveryShipPose(
        plan,
        berthId,
        fit.pose,
        t,
        staySeconds,
        t > staySeconds ? way?.outM : way?.inM,
        false,
      ),
    t = (nowMs - arrivesMs) / 1000,
    left = leftMs === undefined ? Infinity : (leftMs - arrivesMs) / 1000;
  if (left >= staySeconds || t <= left) return at(t);
  const was = at(left);
  if (!was) return;
  // As far out as it was, it takes the way out from there, and what differs melts away.
  const far = Math.max(0, -left / wayInSeconds),
    out = far * wayOutSeconds,
    since = t - left,
    leaves = at(staySeconds + out + since),
    from = at(staySeconds + out);
  if (!leaves || !from) return;
  const s = Math.max(0, 1 - since / (TURN_S + WIDE_S * far)),
    rest = s * s * (3 - 2 * s),
    turn = Math.atan2(
      Math.sin(was.heading - from.heading),
      Math.cos(was.heading - from.heading),
    );
  return {
    x: leaves.x + (was.x - from.x) * rest,
    y: leaves.y + (was.y - from.y) * rest,
    heading: leaves.heading + turn * rest,
    thrust: leaves.thrust,
  };
}
/** How the gate holds it, for the collar and the lights of the berth. */
export function shuttlePhase(
  { arrivesMs, staySeconds }: ShuttleVisit,
  nowMs: number,
  leftMs?: number,
) {
  const t = (nowMs - arrivesMs) / 1000,
    left = leftMs === undefined ? staySeconds : (leftMs - arrivesMs) / 1000;
  if (left < 0 && t > left) return;
  return deliveryShipPhase(t, Math.min(staySeconds, left));
}
