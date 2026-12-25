/**
 * Where the visitors of a station are at a moment (#879). A pure rule over the clock that all players
 * share: the server opens doors for them, the client draws them, and nothing is stored or sent.
 */
import type { StationPoint } from "@sidereal/content/station-plan";
import type { StationPost } from "@sidereal/content/station-posts";
import type { PostRound } from "@sidereal/content/station-rounds";
import {
  stationPostPlace,
  stationPosts,
  type PostPlace,
} from "./station-posts";
import type { CompiledStation } from "./station-structure";

/** They have time, metres per second. */
export const VISITOR_WALK_M_S = 1.25;

export type VisitorNow =
  | { doing: "away" }
  /** `stop`: which one of the round. */
  | { doing: "stays"; stop: number; place: PostPlace }
  | {
      doing: "walks";
      deck: number;
      x: number;
      y: number;
      /** 0 is +Y, counter-clockwise, radians. */
      facing: number;
    };

interface Leg {
  untilMs: number;
  stop?: number;
  /** Corners, each with the metres walked until there. */
  way?: readonly { at: StationPoint; m: number }[];
}
interface Timetable {
  legs: readonly Leg[];
  periodMs: number;
  offsetMs: number;
}
const tables = new WeakMap<PostRound, Timetable>();
function timetable(round: PostRound): Timetable {
  let found = tables.get(round);
  if (found) return found;
  const legs: Leg[] = [];
  let t = 0;
  round.ways.forEach((corners, stop) => {
    let m = 0;
    const way = corners.map((at, i) => {
      const last = corners[i - 1];
      if (last) m += Math.hypot(at[0] - last[0], at[1] - last[1]);
      return { at, m };
    });
    legs.push({ way, untilMs: (t += (m / VISITOR_WALK_M_S) * 1000) });
    const stay = round.stops[stop];
    if (stay) legs.push({ stop, untilMs: (t += stay.minutes * 60_000) });
  });
  const periodMs = Math.max(round.everyMinutes * 60_000, t),
    offsetMs = [...round.party].reduce(
      (h, c) => (h * 31 + c.charCodeAt(0)) % 3_600_000,
      7,
    );
  tables.set(round, (found = { legs, periodMs, offsetMs }));
  return found;
}

/** On their feet and at the stops, minutes. */
export const roundMinutes = (round: PostRound) =>
  timetable(round).legs.at(-1)!.untilMs / 60_000;

/** The round of the first of a party that began last before this moment: when, how long they are on the
 * station, and how long until the next one, ms. */
export function roundTimes(round: PostRound, atMs: number) {
  const { legs, periodMs, offsetMs } = timetable(round),
    first = round.behindS * 1000 - offsetMs;
  return {
    startMs: first + Math.floor((atMs - first) / periodMs) * periodMs,
    lengthMs: legs.at(-1)!.untilMs,
    periodMs,
  };
}

export function visitorNow(
  station: CompiledStation,
  round: PostRound,
  sharedMs: number,
): VisitorNow {
  const { legs, periodMs, offsetMs } = timetable(round),
    t =
      (((sharedMs + offsetMs - round.behindS * 1000) % periodMs) + periodMs) %
      periodMs,
    n = legs.findIndex(({ untilMs }) => t < untilMs),
    leg = legs[n];
  if (!leg) return { doing: "away" };
  if (leg.stop !== undefined) {
    const place = visitorStop(station, round, leg.stop);
    return place
      ? { doing: "stays", stop: leg.stop, place }
      : { doing: "away" };
  }
  const way = leg.way!,
    walked = ((t - (legs[n - 1]?.untilMs ?? 0)) / 1000) * VISITOR_WALK_M_S,
    i = Math.max(
      1,
      way.findIndex(({ m }) => walked < m),
    ),
    from = way[i - 1]!,
    to = way[i]!,
    part = Math.min(1, (walked - from.m) / (to.m - from.m || 1)),
    dx = to.at[0] - from.at[0],
    dy = to.at[1] - from.at[1];
  return {
    doing: "walks",
    deck: round.deck,
    x: from.at[0] + dx * part,
    y: from.at[1] + dy * part,
    facing: Math.atan2(-dx, dy),
  };
}
export function visitorStop(
  station: CompiledStation,
  round: PostRound,
  stop: number,
): PostPlace | undefined {
  const at = round.stops[stop]!;
  return stationPostPlace(station, {
    place: "seat" in at ? at : { ...at, deck: round.deck },
  });
}

/** Where they were seen last, and are seen first: at the gate, looking out of it. */
export function visitorGate(round: PostRound) {
  const [from, at] = round.ways.at(-1)!.slice(-2) as [
    StationPoint,
    StationPoint,
  ];
  return {
    deck: round.deck,
    x: at[0],
    y: at[1],
    facing: Math.atan2(from[0] - at[0], at[1] - from[1]),
  };
}

/** Where somebody of the station is now: at their post, or on their round. */
export function postNow(
  station: CompiledStation,
  post: StationPost,
  sharedMs: number,
): Pick<PostPlace, "deck" | "x" | "y" | "facing"> | undefined {
  if (!post.round) return stationPostPlace(station, post);
  const now = visitorNow(station, post.round, sharedMs);
  return now.doing === "away"
    ? undefined
    : now.doing === "stays"
      ? now.place
      : now;
}
/** Who is on their feet now, for doors that open for them. */
export const visitorsWalking = (station: CompiledStation, sharedMs: number) =>
  stationPosts(station.plan).flatMap(({ id, round }) => {
    const now = round && visitorNow(station, round, sharedMs);
    return now?.doing === "walks" ? [{ id, ...now }] : [];
  });
